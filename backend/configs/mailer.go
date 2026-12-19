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
	"net/textproto"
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

// EmailMessage đóng gói một thư cần gửi qua SMTP (dùng cho cả gửi lẻ lẫn gửi theo lô)
type EmailMessage struct {
	To        string
	Subject   string
	HTMLBody  string
	PlainBody string
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi 1 email hoặc danh sách email dùng chung 1 phiên SMTP duy nhất
// - Cách hoạt động :
//   1. Mở TCP/TLS + STARTTLS (nếu cổng khác 465) + xác thực SMTP PLAIN đúng 1 lần.
//   2. Làm mới deadline I/O (25s) cho từng email, gửi tuần tự và gọi RSET nếu
//      1 địa chỉ nhận bị từ chối mà không làm sập cả lô; tự mở lại kết nối
//      tối đa 1 lần nếu kết nối bị ngắt giữa chừng.
// - Lưu ý          : Khắc phục triệt để lỗi i/o timeout khi gửi nhiều email qua Gmail
// --------------------------------------------------------------------------
func SendEmail(ctx context.Context, toEmail string, subject string, htmlBody string, plainBody string) error {
	errs := SendBatchEmails(ctx, []EmailMessage{{
		To:        toEmail,
		Subject:   subject,
		HTMLBody:  htmlBody,
		PlainBody: plainBody,
	}})
	if len(errs) > 0 {
		return errs[0]
	}
	return nil
}

func SendBatchEmails(ctx context.Context, items []EmailMessage) []error {
	results := make([]error, len(items))
	if len(items) == 0 {
		return results
	}

	cfg := LoadMailerConfig()
	if !cfg.IsConfigured() {
		for i := range results {
			results[i] = ErrSMTPNotConfigured
		}
		return results
	}

	envelopeFrom, fromHeader := resolveSenderAddress(cfg)
	addr := net.JoinHostPort(cfg.Host, cfg.Port)

	openSession := func() (*smtp.Client, net.Conn, error) {
		dialTimeout := 15 * time.Second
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
			return nil, nil, fmt.Errorf("không thể kết nối máy chủ SMTP (%s): %w", addr, err)
		}
		_ = conn.SetDeadline(time.Now().Add(25 * time.Second))

		client, err := smtp.NewClient(conn, cfg.Host)
		if err != nil {
			_ = conn.Close()
			return nil, nil, fmt.Errorf("không thể khởi tạo phiên SMTP: %w", err)
		}

		if cfg.Port != "465" {
			if ok, _ := client.Extension("STARTTLS"); ok {
				tlsCfg := &tls.Config{ServerName: cfg.Host, MinVersion: tls.VersionTLS12}
				if tlsErr := client.StartTLS(tlsCfg); tlsErr != nil {
					_ = client.Close()
					return nil, nil, fmt.Errorf("không thể bật mã hóa STARTTLS: %w", tlsErr)
				}
			}
		}

		if cfg.User != "" && cfg.Pass != "" {
			auth := smtp.PlainAuth("", cfg.User, cfg.Pass, cfg.Host)
			if authErr := client.Auth(auth); authErr != nil {
				_ = client.Close()
				return nil, nil, fmt.Errorf("xác thực SMTP thất bại (kiểm tra SMTP_USER/SMTP_PASS): %w", authErr)
			}
		}
		return client, conn, nil
	}

	var client *smtp.Client
	var conn net.Conn
	defer func() {
		if client != nil {
			_ = client.Quit()
			_ = client.Close()
		}
	}()

	ensureConnected := func() error {
		if client != nil {
			return nil
		}
		c, rawConn, openErr := openSession()
		if openErr != nil {
			return openErr
		}
		client = c
		conn = rawConn
		return nil
	}

	sendOneOnClient := func(c *smtp.Client, rawConn net.Conn, cleanTo string, payload []byte) error {
		ioLimit := time.Now().Add(25 * time.Second)
		if deadline, ok := ctx.Deadline(); ok && deadline.Before(ioLimit) {
			ioLimit = deadline
		}
		_ = rawConn.SetDeadline(ioLimit)

		if err := c.Mail(envelopeFrom); err != nil {
			_ = c.Reset()
			return fmt.Errorf("lỗi thiết lập người gửi SMTP: %w", err)
		}
		if err := c.Rcpt(cleanTo); err != nil {
			_ = c.Reset()
			return fmt.Errorf("lỗi thiết lập người nhận SMTP: %w", err)
		}
		writer, err := c.Data()
		if err != nil {
			_ = c.Reset()
			return fmt.Errorf("không thể gửi nội dung email: %w", err)
		}
		if _, err := writer.Write(payload); err != nil {
			_ = writer.Close()
			return fmt.Errorf("lỗi ghi dữ liệu email: %w", err)
		}
		if err := writer.Close(); err != nil {
			return fmt.Errorf("lỗi hoàn tất gửi email: %w", err)
		}
		return nil
	}

	for idx, item := range items {
		if ctxErr := ctx.Err(); ctxErr != nil {
			results[idx] = ctxErr
			continue
		}

		cleanTo := sanitizeHeader(item.To)
		if parsedTo, parseErr := mail.ParseAddress(cleanTo); parseErr == nil && strings.Contains(parsedTo.Address, "@") {
			cleanTo = sanitizeHeader(parsedTo.Address)
		}
		if cleanTo == "" || !strings.Contains(cleanTo, "@") {
			results[idx] = errors.New("địa chỉ email người nhận không hợp lệ")
			continue
		}

		boundary := fmt.Sprintf("openresearch-alt-%d-%d", time.Now().UnixNano(), idx)
		encodedSubject := mime.BEncoding.Encode("utf-8", sanitizeHeader(item.Subject))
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
		msg.WriteString(item.PlainBody)
		msg.WriteString("\r\n")
		msg.WriteString(fmt.Sprintf("--%s\r\n", boundary))
		msg.WriteString("Content-Type: text/html; charset=UTF-8\r\n")
		msg.WriteString("Content-Transfer-Encoding: 8bit\r\n\r\n")
		msg.WriteString(item.HTMLBody)
		msg.WriteString("\r\n")
		msg.WriteString(fmt.Sprintf("--%s--\r\n", boundary))

		if connErr := ensureConnected(); connErr != nil {
			results[idx] = connErr
			continue
		}

		sendErr := sendOneOnClient(client, conn, cleanTo, []byte(msg.String()))
		if sendErr != nil {
			var protoErr *textproto.Error
			// Nếu SMTP trả mã lỗi giao thức (vd 550 sai người nhận), phiên TCP vẫn khỏe -> giữ nguyên kết nối cho thư tiếp theo
			if errors.As(sendErr, &protoErr) || errors.Is(sendErr, context.Canceled) || errors.Is(sendErr, context.DeadlineExceeded) {
				results[idx] = sendErr
				continue
			}
			// Thử kết nối lại 1 lần chỉ khi kết nối TCP bị ngắt bất ngờ giữa chừng
			_ = client.Close()
			client = nil
			conn = nil
			if reopenErr := ensureConnected(); reopenErr == nil {
				sendErr = sendOneOnClient(client, conn, cleanTo, []byte(msg.String()))
			}
		}
		results[idx] = sendErr
	}

	return results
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi Email thông báo thông tin đăng nhập / mật khẩu tạm thời (dùng chung)
// - Cách hoạt động : Định dạng hộp thông tin tài khoản (vai trò nếu có, email đăng nhập,
//                    mật khẩu tạm) kèm cảnh báo bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp
// - Lưu ý          : Dùng chung cho luồng Quên mật khẩu OTP, Admin cấp lại MK và Admin tạo mới tài khoản
// --------------------------------------------------------------------------
func sendCredentialBoxEmail(ctx context.Context, toEmail string, userName string, subject string, headerTitle string, introText string, roleLabel string, passwordLabel string, tempPassword string) error {
	cleanRole := strings.TrimSpace(roleLabel)
	plainRoleLine := ""
	htmlRoleRow := ""
	if cleanRole != "" {
		plainRoleLine = fmt.Sprintf("Vai trò: %s\n", cleanRole)
		htmlRoleRow = fmt.Sprintf(
			`<div style="font-size:12px;color:#64748b;margin-bottom:6px;">Vai trò: <strong style="color:#0f172a;">%s</strong></div>`,
			html.EscapeString(cleanRole),
		)
	}

	plain := fmt.Sprintf(
		"Xin chào %s,\n\n%s\n\n%sEmail đăng nhập: %s\n%s: %s\n\nVì lý do bảo mật, hệ thống sẽ yêu cầu bạn tự đổi sang mật khẩu cá nhân mới ngay sau khi đăng nhập.",
		userName, introText, plainRoleLine, toEmail, passwordLabel, tempPassword,
	)
	bodyHTML := fmt.Sprintf(`
      <p>%s</p>
      <div style="margin:16px 0;padding:14px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
        %s
        <div style="font-size:12px;color:#64748b;margin-bottom:6px;">Email đăng nhập: <strong style="color:#0f172a;">%s</strong></div>
        <div style="font-size:12px;color:#64748b;margin-bottom:4px;">%s:</div>
        <div style="font-family:'Courier New',monospace;font-size:20px;font-weight:800;color:#5138d6;letter-spacing:0.06em;">%s</div>
      </div>
      <p style="margin-bottom:0;color:#b45309;font-size:13px;font-weight:600;">Lưu ý bảo mật: Ngay khi đăng nhập bằng mật khẩu tạm trên, hệ thống sẽ bắt buộc bạn đặt mật khẩu cá nhân mới trước khi truy cập dữ liệu nghiên cứu.</p>`,
		html.EscapeString(introText), htmlRoleRow, html.EscapeString(toEmail), html.EscapeString(passwordLabel), html.EscapeString(tempPassword),
	)
	return SendEmail(ctx, toEmail, subject, wrapEmailTemplate(headerTitle, userName, bodyHTML), plain)
}

// SendTemporaryPasswordEmail gửi thông báo tự động kèm mật khẩu tạm thời cho người dùng
func SendTemporaryPasswordEmail(ctx context.Context, toEmail string, userName string, tempPassword string, initiatedByAdmin bool) error {
	subject := "[OpenResearch] Mật khẩu tạm thời đăng nhập hệ thống"
	reasonText := "Bạn vừa hoàn tất xác minh OTP khôi phục mật khẩu."
	if initiatedByAdmin {
		reasonText = "Quản trị viên hệ thống OpenResearch vừa cấp lại mật khẩu tạm thời cho tài khoản của bạn."
	}
	return sendCredentialBoxEmail(ctx, toEmail, userName, subject, "Thông báo cấp lại mật khẩu", reasonText, "", "Mật khẩu tạm thời hiện tại", tempPassword)
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi Email bàn giao tài khoản nội bộ mới do Quản trị viên trường cấp phát
// - Cách hoạt động : Gửi Email đăng nhập, vai trò được cấp và mật khẩu tạm ban đầu
//                    qua SMTP kèm nhắc nhở đổi mật khẩu ngay lần đăng nhập đầu tiên
// - Lưu ý          : Dùng riêng cho luồng Admin tạo mới tài khoản (thay thế tự đăng ký)
// --------------------------------------------------------------------------
func SendAccountProvisionedEmail(ctx context.Context, toEmail string, userName string, roleName string, tempPassword string) error {
	subject := "[OpenResearch] Thông tin tài khoản nghiên cứu nội bộ mới"
	roleDisplay := "Nghiên cứu viên (Researcher)"
	if strings.EqualFold(strings.TrimSpace(roleName), "Admin") {
		roleDisplay = "Quản trị viên Hệ thống (Admin)"
	}
	introText := "Quản trị viên hệ thống OpenResearch tại Trường Đại học Công nghệ Sài Gòn (STU) vừa tạo và cấp phát tài khoản truy cập nội bộ cho bạn."
	return sendCredentialBoxEmail(ctx, toEmail, userName, subject, "Cấp phát tài khoản nội bộ STU", introText, roleDisplay, "Mật khẩu tạm thời ban đầu", tempPassword)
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

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi Email thông báo Lời mời tham gia Dự án Nghiên cứu
// - Cách hoạt động : Escape HTML toàn bộ tên dự án, mã dự án và tên người mời,
//                    bọc trong template học thuật OpenResearch STU rồi gửi qua SMTP
// - Lưu ý          : Gọi bất đồng bộ ở nền (best-effort) không chặn thao tác mời
// --------------------------------------------------------------------------
func SendProjectInvitationEmail(ctx context.Context, toEmail string, inviteeName string, inviterName string, projectCode string, projectName string) error {
	subject := fmt.Sprintf("[OpenResearch] Lời mời tham gia dự án %s", strings.TrimSpace(projectCode))
	plain := fmt.Sprintf(
		"Xin chào %s,\n\n%s vừa mời bạn tham gia dự án nghiên cứu \"%s\" (%s) trên hệ thống OpenResearch.\nVui lòng đăng nhập vào hệ thống và kiểm tra mục Lời mời dự án để Chấp nhận hoặc Từ chối.",
		inviteeName, inviterName, projectName, projectCode,
	)
	bodyHTML := fmt.Sprintf(`
      <p><strong>%s</strong> vừa gửi cho bạn lời mời cộng tác trong dự án nghiên cứu sau:</p>
      <div style="margin:16px 0;padding:14px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
        <div style="font-size:12px;color:#5138d6;font-weight:700;margin-bottom:4px;">%s</div>
        <div style="font-size:15px;font-weight:700;color:#0f172a;">%s</div>
      </div>
      <p style="margin-bottom:0;color:#475569;font-size:13px;">Hãy đăng nhập vào <strong>OpenResearch</strong> và mở mục <em>Lời mời tham gia dự án</em> để xác nhận tham gia.</p>`,
		html.EscapeString(inviterName), html.EscapeString(projectCode), html.EscapeString(projectName),
	)
	return SendEmail(ctx, toEmail, subject, wrapEmailTemplate("Lời mời tham gia dự án nghiên cứu", inviteeName, bodyHTML), plain)
}

// BuildTaskAssignedEmail tạo EmailMessage thông báo giao việc (dùng chung cho gửi lẻ và gửi lô)
func BuildTaskAssignedEmail(toEmail string, assigneeName string, projectCode string, projectName string, taskTitle string, dueDate string, priorityLabel string, assignerName string) EmailMessage {
	subject := fmt.Sprintf("[OpenResearch] Công việc mới trong %s: %s", strings.TrimSpace(projectCode), strings.TrimSpace(taskTitle))
	plain := fmt.Sprintf(
		"Xin chào %s,\n\n%s vừa phân công cho bạn công việc mới trong dự án %s (%s):\n- Công việc: %s\n- Độ ưu tiên: %s\n- Hạn hoàn thành: %s\n\nVui lòng truy cập bảng Kanban của dự án để theo dõi và cập nhật tiến độ.",
		assigneeName, assignerName, projectName, projectCode, taskTitle, priorityLabel, dueDate,
	)
	bodyHTML := fmt.Sprintf(`
      <p><strong>%s</strong> vừa phân công cho bạn một công việc mới trong dự án <strong>%s — %s</strong>:</p>
      <div style="margin:16px 0;padding:14px 18px;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;">
        <div style="font-size:15px;font-weight:700;color:#0f172a;margin-bottom:8px;">%s</div>
        <div style="font-size:13px;color:#334155;">Mức độ ưu tiên: <strong>%s</strong></div>
        <div style="font-size:13px;color:#334155;">Hạn hoàn thành: <strong>%s</strong></div>
      </div>
      <p style="margin-bottom:0;color:#475569;font-size:13px;">Hãy mở tab <em>Công việc (Kanban)</em> của dự án để xem danh sách bước thực hiện và trao đổi cùng nhóm.</p>`,
		html.EscapeString(assignerName), html.EscapeString(projectCode), html.EscapeString(projectName),
		html.EscapeString(taskTitle), html.EscapeString(priorityLabel), html.EscapeString(dueDate),
	)
	return EmailMessage{
		To:        toEmail,
		Subject:   subject,
		HTMLBody:  wrapEmailTemplate("Thông báo giao công việc mới", assigneeName, bodyHTML),
		PlainBody: plain,
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi Email thông báo Phân công Công việc mới trên bảng Kanban
// - Cách hoạt động : Thông tin rõ dự án, tên công việc, độ ưu tiên và hạn chót
// - Lưu ý          : Chạy best-effort không làm gián đoạn giao dịch tạo công việc
// --------------------------------------------------------------------------
func SendTaskAssignedEmail(ctx context.Context, toEmail string, assigneeName string, projectCode string, projectName string, taskTitle string, dueDate string, priorityLabel string, assignerName string) error {
	m := BuildTaskAssignedEmail(toEmail, assigneeName, projectCode, projectName, taskTitle, dueDate, priorityLabel, assignerName)
	return SendEmail(ctx, m.To, m.Subject, m.HTMLBody, m.PlainBody)
}

// BuildTaskDeadlineReminderEmail tạo EmailMessage nhắc hạn 3 cấp (dùng chung cho gửi lẻ và gửi lô)
func BuildTaskDeadlineReminderEmail(toEmail string, assigneeName string, projectCode string, projectName string, taskTitle string, dueDate string, deadlineLabel string) EmailMessage {
	subject := fmt.Sprintf("[OpenResearch] Nhắc hạn (%s) — %s", strings.TrimSpace(deadlineLabel), strings.TrimSpace(taskTitle))
	plain := fmt.Sprintf(
		"Xin chào %s,\n\nCông việc của bạn trong dự án %s (%s) đang cần chú ý tiến độ:\n- Công việc: %s\n- Hạn chót: %s\n- Tình trạng hạn: %s\n\nVui lòng đăng nhập OpenResearch để cập nhật trạng thái hoặc nộp kết quả nghiệm thu.",
		assigneeName, projectName, projectCode, taskTitle, dueDate, deadlineLabel,
	)
	bodyHTML := fmt.Sprintf(`
      <p>Công việc bạn đang phụ trách trong dự án <strong>%s — %s</strong> cần được ưu tiên xử lý:</p>
      <div style="margin:16px 0;padding:14px 18px;background:#fff7ed;border:1px solid #fdba74;border-radius:10px;">
        <div style="font-size:15px;font-weight:700;color:#9a3412;margin-bottom:8px;">%s</div>
        <div style="font-size:13px;color:#7c2d12;">Tình trạng: <strong>%s</strong></div>
        <div style="font-size:13px;color:#7c2d12;">Hạn chót: <strong>%s</strong></div>
      </div>
      <p style="margin-bottom:0;color:#475569;font-size:13px;">Hãy mở bảng Kanban của dự án để hoàn tất công việc nhỏ hoặc chuyển sang <em>Chờ nghiệm thu</em>.</p>`,
		html.EscapeString(projectCode), html.EscapeString(projectName),
		html.EscapeString(taskTitle), html.EscapeString(deadlineLabel), html.EscapeString(dueDate),
	)
	return EmailMessage{
		To:        toEmail,
		Subject:   subject,
		HTMLBody:  wrapEmailTemplate("Nhắc nhở hạn hoàn thành công việc", assigneeName, bodyHTML),
		PlainBody: plain,
	}
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gửi Email Nhắc hạn 3 cấp cho Công việc Sắp đến hạn / Hôm nay / Quá hạn
// - Cách hoạt động : Hiển thị rõ nhãn cảnh báo hạn (OVERDUE / DUE_TODAY / DUE_SOON)
// - Lưu ý          : Dùng chung cho nút nhắc thủ công của Chủ nhiệm và worker 6 giờ
// --------------------------------------------------------------------------
func SendTaskDeadlineReminderEmail(ctx context.Context, toEmail string, assigneeName string, projectCode string, projectName string, taskTitle string, dueDate string, deadlineLabel string) error {
	m := BuildTaskDeadlineReminderEmail(toEmail, assigneeName, projectCode, projectName, taskTitle, dueDate, deadlineLabel)
	return SendEmail(ctx, m.To, m.Subject, m.HTMLBody, m.PlainBody)
}
