package middleware

import (
	"fmt"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Gắn các HTTP Security Headers bảo vệ hệ thống ở môi trường Production
// - Cách hoạt động : Bổ sung header chống MIME-sniffing, clickjacking, rò rỉ
//                    referrer và chỉ bật HSTS khi COOKIE_SECURE=true (HTTPS).
// - Lưu ý          : Không ép buộc HSTS trên localhost HTTP tránh kẹt trình duyệt.
// --------------------------------------------------------------------------
func SecurityHeadersMiddleware() gin.HandlerFunc {
	enableHSTS := strings.EqualFold(strings.TrimSpace(os.Getenv("COOKIE_SECURE")), "true")

	return func(c *gin.Context) {
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "geolocation=(), microphone=(), camera=()")
		if enableHSTS {
			// Chỉ bật Strict-Transport-Security khi chạy HTTPS thật
			h.Set("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
		}
		c.Next()
	}
}

type rateLimitBucket struct {
	timestamps []time.Time
	lastSeen   time.Time
}

type rateLimiter struct {
	mu          sync.Mutex
	scope       string
	maxRequests int
	window      time.Duration
	buckets     map[string]*rateLimitBucket
}

// --------------------------------------------------------------------------
// [CƠ CHẾ]: Bộ giới hạn tốc độ truy cập trong RAM (Sliding Window Rate Limiter)
// - Cách hoạt động : Lưu mốc thời gian các request hợp lệ trong cửa sổ `window`
//                    theo định danh (ưu tiên userID nếu đã xác thực, ngược lại IP).
//                    Goroutine nền dọn dẹp bucket quá hạn tránh rò rỉ bộ nhớ.
// - Lưu ý          : Nếu vượt ngưỡng, trả HTTP 429 kèm header Retry-After.
// --------------------------------------------------------------------------
func RateLimitMiddleware(scope string, maxRequests int, window time.Duration) gin.HandlerFunc {
	if maxRequests <= 0 {
		maxRequests = 10
	}
	if window <= 0 {
		window = time.Minute
	}

	limiter := &rateLimiter{
		scope:       scope,
		maxRequests: maxRequests,
		window:      window,
		buckets:     make(map[string]*rateLimitBucket),
	}

	// Goroutine nền dọn dẹp các IP/User không hoạt động sau 2 lần cửa sổ thời gian
	go func() {
		cleanupInterval := window
		if cleanupInterval < 30*time.Second {
			cleanupInterval = 30 * time.Second
		}
		ticker := time.NewTicker(cleanupInterval)
		defer ticker.Stop()

		for now := range ticker.C {
			limiter.cleanupExpired(now)
		}
	}()

	return func(c *gin.Context) {
		key := limiter.buildKey(c)
		allowed, retryAfterSec := limiter.allow(key, time.Now())
		if !allowed {
			msg := fmt.Sprintf("Bạn thao tác quá nhanh, vui lòng thử lại sau %d giây", retryAfterSec)
			c.Header("Retry-After", fmt.Sprintf("%d", retryAfterSec))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"message": msg,
				"error":   msg,
			})
			return
		}
		c.Next()
	}
}

func (l *rateLimiter) buildKey(c *gin.Context) string {
	if uidVal, exists := c.Get("userID"); exists {
		if uid, ok := uidVal.(uint); ok && uid > 0 {
			return fmt.Sprintf("%s:uid:%d", l.scope, uid)
		}
	}
	return fmt.Sprintf("%s:ip:%s", l.scope, c.ClientIP())
}

func (l *rateLimiter) allow(key string, now time.Time) (bool, int) {
	cutoff := now.Add(-l.window)

	l.mu.Lock()
	defer l.mu.Unlock()

	bucket, exists := l.buckets[key]
	if !exists {
		l.buckets[key] = &rateLimitBucket{
			timestamps: []time.Time{now},
			lastSeen:   now,
		}
		return true, 0
	}

	// Lọc giữ lại chỉ các request còn nằm trong cửa sổ trượt
	kept := bucket.timestamps[:0]
	for _, ts := range bucket.timestamps {
		if ts.After(cutoff) {
			kept = append(kept, ts)
		}
	}
	bucket.timestamps = kept
	bucket.lastSeen = now

	if len(bucket.timestamps) >= l.maxRequests {
		waitDuration := bucket.timestamps[0].Add(l.window).Sub(now)
		retrySec := int(waitDuration.Seconds()) + 1
		if retrySec < 1 {
			retrySec = 1
		}
		return false, retrySec
	}

	bucket.timestamps = append(bucket.timestamps, now)
	return true, 0
}

func (l *rateLimiter) cleanupExpired(now time.Time) {
	expireBefore := now.Add(-2 * l.window)
	l.mu.Lock()
	defer l.mu.Unlock()
	for k, b := range l.buckets {
		if b.lastSeen.Before(expireBefore) {
			delete(l.buckets, k)
		}
	}
}
