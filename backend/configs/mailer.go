package configs

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"errors"
	"fmt"
	"html"
	"math/big"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"os"
	"strings"
	"time"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Cấu hình máy chủ gửi Email SMTP từ biến môi trường (backend/.env)
// - Cách hoạt động : Đọc SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM;
//                    hỗ trợ cả Gmail SMTP (App Password 587/465) lẫn Mailpit cục bộ
// - Lưu ý          : Tự loại bỏ khoảng trắng thừa trong Gmail App Password
// --------------------------------------------------------------------------
type MailerConfig struct {
	Host string
	Port string
	User string
	Pass string
	From string
}

var ErrSMTPNotConfigured = errors.New("chưa cấu hình máy chủ SMTP (SMTP_HOST/SMTP_USER/SMTP_PASS) trong backend/.env")

func LoadMailerConfig() MailerConfig {
	host := strings.TrimSpace(os.Getenv("SMTP_HOST"))
	port := strings.TrimSpace(os.Getenv("SMTP_PORT"))
	if port == "" && host != "" {
		port = "587"
	}
	user := strings.TrimSpace(os.Getenv("SMTP_USER"))
	pass := strings.ReplaceAll(strings.TrimSpace(os.Getenv("SMTP_PASS")), " ", "")
	from := strings.TrimSpace(os.Getenv("SMTP_FROM"))
	if from == "" {
		if user != "" {
			from = user
		} else {
			from = "no-reply@openresearch.local"
		}
	}
	return MailerConfig{
		Host: host,
		Port: port,
		User: user,
		Pass: pass,
		From: from,
	}
}

// IsConfigured kiểm tra hệ thống đã sẵn sàng gửi mail SMTP thật (Gmail / STU / Mailpit local) hay chưa
func (c MailerConfig) IsConfigured() bool {
	if c.Host == "" || c.Port == "" {
		return false
	}
	lowerHost := strings.ToLower(c.Host)
	if lowerHost == "127.0.0.1" || lowerHost == "localhost" {
		return true
	}
	return c.User != "" && c.Pass != ""
}

// sanitizeHeader loại bỏ CR/LF chống tấn công Email Header Injection
func sanitizeHeader(v string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(strings.TrimSpace(v))
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Chuẩn hóa địa chỉ người gửi từ biến môi trường SMTP_FROM
// - Cách hoạt động : Dùng net/mail.ParseAddress tách riêng email trần (dùng cho
//                    lệnh SMTP MAIL FROM:<email>) và tên hiển thị (dùng cho header From)
// - Lưu ý          : Hỗ trợ cả 2 định dạng "Tên <a@b.com>" lẫn "a@b.com"
// --------------------------------------------------------------------------
func resolveSenderAddress(cfg MailerConfig) (envelopeAddr string, fromHeader string) {
	defaultName := "OpenResearch STU"
	rawFrom := sanitizeHeader(cfg.From)

	if rawFrom != "" {
		// Tách tên hiển thị và email thuần theo chuẩn RFC 5322 (tránh lỗi lồng cặp ngoặc <...>)
		if parsed, err := mail.ParseAddress(rawFrom); err == nil && strings.Contains(parsed.Address, "@") {
			addr := sanitizeHeader(parsed.Address)
			name := sanitizeHeader(parsed.Name)
			if name == "" {
				name = defaultName
			}
			formatted := (&mail.Address{Name: name, Address: addr}).String()
			return addr, formatted
		}
		if strings.Contains(rawFrom, "@") && !strings.ContainsAny(rawFrom, " <>") {
			formatted := (&mail.Address{Name: defaultName, Address: rawFrom}).String()
			return rawFrom, formatted
		}
	}

	// Fallback về SMTP_USER nếu SMTP_FROM trống hoặc sai định dạng
	cleanUser := sanitizeHeader(cfg.User)
	if strings.Contains(cleanUser, "@") {
		formatted := (&mail.Address{Name: defaultName, Address: cleanUser}).String()
		return cleanUser, formatted
	}

	fallback := "no-reply@openresearch.local"
	return fallback, (&mail.Address{Name: defaultName, Address: fallback}).String()
}

// SendEmail gửi email HTML + PlainText qua giao thức SMTP chuẩn (hỗ trợ STARTTLS 587, SSL 465, Mailpit)
func SendEmail(ctx context.Context, toEmail string, subject string, htmlBody string, plainBody string) error {
	cfg := LoadMailerConfig()
	if !cfg.IsConfigured() {
		return ErrSMTPNotConfigured
	}

	cleanTo := sanitizeHeader(toEmail)
	if parsedTo, err := mail.ParseAddress(cleanTo); err == nil && strings.Contains(parsedTo.Address, "@") {
		cleanTo = sanitizeHeader(parsedTo.Address)
	}
	if cleanTo == "" || !strings.Contains(cleanTo, "@") {
		return errors.New("địa chỉ email người nhận không hợp lệ")
	}

	boundary := fmt.Sprintf("openresearch-alt-%d", time.Now().UnixNano())
	encodedSubject := mime.BEncoding.Encode("utf-8", sanitizeHeader(subject))
	envelopeFrom, fromHeader := resolveSenderAddress(cfg)

	var msg strings.Builder
	msg.WriteString(fmt.Sprintf("From: %s\r\n", fromHeader))
	msg.WriteString(fmt.Sprintf("To: <%s>\r\n", cleanTo))
	msg.WriteString(fmt.Sprintf("Subject: %s\r\n", encodedSubject))
	msg.WriteString("MIME-Version: 1.0\r\n")
	msg.WriteString(fmt.Sprintf("Content-Type: multipart/alternative; boundary=\"%s\"\r\n", boundary))
	msg.WriteString("\r\n")
	msg.WriteString(fmt.Sprintf("--%s\r\n", boundary))
	msg.WriteString("Content-Type: text/plain; charset=UTF-8\r\n")
	msg.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	msg.WriteString(plainBody)
	msg.WriteString("\r\n")
	msg.WriteString(fmt.Sprintf("--%s\r\n", boundary))
	msg.WriteString("Content-Type: text/html; charset=UTF-8\r\n")
	msg.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
	msg.WriteString(htmlBody)
	msg.WriteString("\r\n")
	msg.WriteString(fmt.Sprintf("--%s--\r\n", boundary))

	addr := net.JoinHostPort(cfg.Host, cfg.Port)
	dialTimeout := 12 * time.Second
	if deadline, ok := ctx.Deadline(); ok {
		if rem := time.Until(deadline); rem > 0 && rem < dialTimeout {
			dialTimeout = rem
		}
	}

	dialer := &net.Dialer{Timeout: dialTimeout}
	var conn net.Conn
	var err error
	if cfg.Port == "465" {
		tlsCfg := &tls.Config{ServerName: cfg.Host, MinVersion: tls.VersionTLS12}
		conn, err = tls.DialWithDialer(dialer, "tcp", addr, tlsCfg)
	} else {
		conn, err = dialer.DialContext(ctx, "tcp", addr)
	}
	if err != nil {
		return fmt.Errorf("không thể kết nối máy chủ SMTP (%s): %w", addr, err)
	}
	_ = conn.SetDeadline(time.Now().Add(dialTimeout))

	client, err := smtp.NewClient(conn, cfg.Host)
	if err != nil {
		_ = conn.Close()
		return fmt.Errorf("không thể khởi tạo phiên SMTP: %w", err)
	}
	defer func() {
		_ = client.Close()
	}()

	if cfg.Port != "465" {
		if ok, _ := client.Extension("STARTTLS"); ok {
			tlsCfg := &tls.Config{ServerName: cfg.Host, MinVersion: tls.VersionTLS12}
			if tlsErr := client.StartTLS(tlsCfg); tlsErr != nil {
				return fmt.Errorf("không thể bật mã hóa STARTTLS: %w", tlsErr)
			}
		}
	}

	if cfg.User != "" && cfg.Pass != "" {
		auth := smtp.PlainAuth("", cfg.User, cfg.Pass, cfg.Host)
		if authErr := client.Auth(auth); authErr != nil {
			return fmt.Errorf("xác thực SMTP thất bại (kiểm tra SMTP_USER/SMTP_PASS): %w", authErr)
		}
	}

	if err := client.Mail(envelopeFrom); err != nil {
		return fmt.Errorf("lỗi thiết lập người gửi SMTP: %w", err)
	}
	if err := client.Rcpt(cleanTo); err != nil {
		return fmt.Errorf("lỗi thiết lập người nhận SMTP: %w", err)
	}

	writer, err := client.Data()
	if err != nil {
		return fmt.Errorf("không thể gửi nội dung email: %w", err)
	}
	if _, err := writer.Write([]byte(msg.String())); err != nil {
		_ = writer.Close()
		return fmt.Errorf("lỗi ghi dữ liệu email: %w", err)
	}
	if err := writer.Close(); err != nil {
		return fmt.Errorf("lỗi hoàn tất gửi email: %w", err)
	}

	_ = client.Quit()
	return nil
}

// wrapEmailTemplate bọc nội dung thông báo trong khung HTML học thuật OpenResearch STU thống nhất
func wrapEmailTemplate(title string, greetingName string, bodyHTML string) string {
	safeName := html.EscapeString(strings.TrimSpace(greetingName))
	if safeName == "" {
		safeName = "bạn"
	}
	safeTitle := html.EscapeString(title)
	return fmt.Sprintf(`<!DOCTYPE html>
<html lang="vi">
<head><meta charset="UTF-8"><title>%s</title></head>
<body style="margin:0;padding:24px;background:#f7f7fc;font-family:'Segoe UI',Arial,sans-serif;color:#1e293b;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e5e5f0;border-radius:14px;overflow:hidden;box-shadow:0 6px 20px rgba(25,23,53,0.06);">
    <div style="background:#191735;color:#ffffff;padding:20px 24px;">
      <div style="font-size:12px;letter-spacing:0.08em;text-transform:uppercase;color:#a5b4fc;font-weight:700;">OpenResearch • Đại học Công nghệ Sài Gòn (STU)</div>
      <h2 style="margin:6px 0 0;font-size:18px;font-weight:700;">%s</h2>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#334155;">
      <p style="margin-top:0;">Xin chào <strong>%s</strong>,</p>
      %s
      <hr style="border:none;border-top:1px solid #e2e8f0;margin:20px 0;" />
      <p style="margin:0;font-size:12px;color:#64748b;">
        Email này được gửi tự động từ hệ thống Quản lý Bài báo Khoa học OpenResearch. Vui lòng không chia sẻ mã OTP hoặc mật khẩu tạm thời cho bất kỳ ai.
      </p>
    </div>
  </div>
</body>
</html>`, safeTitle, safeTitle, safeName, bodyHTML)
}

// SendForgotPasswordOTPEmail gửi mã OTP 6 số xác minh khôi phục mật khẩu
func SendForgotPasswordOTPEmail(ctx context.Context, toEmail string, userName string, otpCode string, ttlMinutes int) error {
	subject := "[OpenResearch] Mã OTP xác nhận khôi phục mật khẩu"
	plain := fmt.Sprintf(
		"Xin chào %s,\n\nMã OTP xác nhận khôi phục mật khẩu của bạn là: %s\nMã có hiệu lực trong %d phút.\n\nNếu bạn không thực hiện yêu cầu này, hãy bỏ qua email này — mật khẩu hiện tại của bạn vẫn an toàn.",
		userName, otpCode, ttlMinutes,
	)
	bodyHTML := fmt.Sprintf(`
      <p>Hệ thống vừa nhận được yêu cầu khôi phục mật khẩu cho tài khoản <strong>%s</strong>.</p>
      <p>Vui lòng nhập mã xác nhận OTP dưới đây vào màn hình <strong>Quên mật khẩu</strong> (hiệu lực trong <strong>%d phút</strong>):</p>
      <div style="margin:18px 0;padding:14px 18px;background:#eef2ff;border:1px dashed #818cf8;border-radius:10px;text-align:center;">
        <span style="font-family:'Courier New',monospace;font-size:28px;font-weight:800;letter-spacing:0.28em;color:#4338ca;">%s</span>
      </div>
      <p style="margin-bottom:0;color:#475569;font-size:13px;">Nếu bạn không phải người gửi yêu cầu, bạn có thể bỏ qua email này — mật khẩu hiện tại của bạn hoàn toàn không bị thay đổi.</p>`,
		html.EscapeString(toEmail), ttlMinutes, html.EscapeString(otpCode),
	)
	return SendEmail(ctx, toEmail, subject, wrapEmailTemplate("Xác minh khôi phục mật khẩu", userName, bodyHTML), plain)
}

// SendTemporaryPasswordEmail gửi thông báo tự động kèm mật khẩu tạm thời cho người dùng
func SendTemporaryPasswordEmail(ctx context.Context, toEmail string, userName string, tempPassword string, initiatedByAdmin bool) error {
	subject := "[OpenResearch] Mật khẩu tạm thời đăng nhập hệ thống"
	reasonText := "Bạn vừa hoàn tất xác minh OTP khôi phục mật khẩu."
	if initiatedByAdmin {
		reasonText = "Quản trị viên hệ thống OpenResearch vừa cấp lại mật khẩu tạm thời cho tài khoản của bạn."
	}
	plain := fmt.Sprintf(
		"Xin chào %s,\n\n%s\n\nEmail đăng nhập: %s\nMật khẩu tạm thời: %s\n\nVì lý do bảo mật, hệ thống sẽ yêu cầu bạn tự đổi sang mật khẩu cá nhân mới ngay sau khi đăng nhập.",
		userName, reasonText, toEmail, tempPassword,
	)
	bodyHTML := fmt.Sprintf(`
      <p>%s</p>
      <div style="margin:16px 0;padding:14px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
        <div style="font-size:12px;color:#64748b;margin-bottom:6px;">Email đăng nhập: <strong style="color:#0f172a;">%s</strong></div>
        <div style="font-size:12px;color:#64748b;margin-bottom:4px;">Mật khẩu tạm thời hiện tại:</div>
        <div style="font-family:'Courier New',monospace;font-size:20px;font-weight:800;color:#5138d6;letter-spacing:0.06em;">%s</div>
      </div>
      <p style="margin-bottom:0;color:#b45309;font-size:13px;font-weight:600;">Lưu ý bảo mật: Ngay khi đăng nhập bằng mật khẩu tạm trên, hệ thống sẽ bắt buộc bạn đặt mật khẩu cá nhân mới trước khi truy cập dữ liệu nghiên cứu.</p>`,
		html.EscapeString(reasonText), html.EscapeString(toEmail), html.EscapeString(tempPassword),
	)
	return SendEmail(ctx, toEmail, subject, wrapEmailTemplate("Thông báo cấp lại mật khẩu", userName, bodyHTML), plain)
}

// GenerateRandomOTP6 sinh mã OTP gồm đúng 6 chữ số ngẫu nhiên an toàn mật mã
func GenerateRandomOTP6() (string, error) {
	var digits [6]byte
	for i := range digits {
		n, err := rand.Int(rand.Reader, big.NewInt(10))
		if err != nil {
			return "", err
		}
		digits[i] = byte('0') + byte(n.Int64())
	}
	return string(digits[:]), nil
}

// GenerateTemporaryPassword sinh mật khẩu tạm ngẫu nhiên đạt chuẩn mạnh (chữ hoa, chữ thường, số, ký tự đặc biệt)
func GenerateTemporaryPassword(length int) (string, error) {
	if length < 10 {
		length = 10
	}
	const (
		uppers  = "ABCDEFGHJKLMNPQRSTUVWXYZ"
		lowers  = "abcdefghijkmnpqrstuvwxyz"
		nums    = "23456789"
		special = "@#$%&*!"
		all     = uppers + lowers + nums + special
	)

	pick := func(charset string) (byte, error) {
		n, err := rand.Int(rand.Reader, big.NewInt(int64(len(charset))))
		if err != nil {
			return 0, err
		}
		return charset[n.Int64()], nil
	}

	buf := make([]byte, length)
	requiredSets := []string{uppers, lowers, nums, special}
	for i, set := range requiredSets {
		ch, err := pick(set)
		if err != nil {
			return "", err
		}
		buf[i] = ch
	}
	for i := len(requiredSets); i < length; i++ {
		ch, err := pick(all)
		if err != nil {
			return "", err
		}
		buf[i] = ch
	}
	// Xáo trộn Fisher-Yates bằng crypto/rand
	for i := len(buf) - 1; i > 0; i-- {
		jBig, err := rand.Int(rand.Reader, big.NewInt(int64(i+1)))
		if err != nil {
			return "", err
		}
		j := int(jBig.Int64())
		buf[i], buf[j] = buf[j], buf[i]
	}
	return string(buf), nil
}
