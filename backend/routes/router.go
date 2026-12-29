package routes

import (
	"context"
	"log"
	"net/http"
	adminctrl "openresearch-backend/controllers/admin"
	aictrl "openresearch-backend/controllers/ai"
	dashctrl "openresearch-backend/controllers/dashboard"
	paperctrl "openresearch-backend/controllers/paper"
	projectctrl "openresearch-backend/controllers/project"
	rsdocumentctrl "openresearch-backend/controllers/rsdocument"
	taskctrl "openresearch-backend/controllers/task"
	userctrl "openresearch-backend/controllers/user"
	"openresearch-backend/middleware"
	adminrepo "openresearch-backend/repo/admin"
	airepo "openresearch-backend/repo/ai"
	categoryrepo "openresearch-backend/repo/category"
	dashrepo "openresearch-backend/repo/dashboard"
	paperrepo "openresearch-backend/repo/paper"
	projectrepo "openresearch-backend/repo/project"
	rolerepo "openresearch-backend/repo/role"
	rsdocumentrepo "openresearch-backend/repo/rsdocument"
	taskrepo "openresearch-backend/repo/task"
	userrepo "openresearch-backend/repo/user"
	adminservice "openresearch-backend/services/admin"
	aiservice "openresearch-backend/services/ai"
	dashservice "openresearch-backend/services/dashboard"
	paperservice "openresearch-backend/services/paper"
	projectservice "openresearch-backend/services/project"
	rsservice "openresearch-backend/services/rsdocument"
	taskservice "openresearch-backend/services/task"
	userservice "openresearch-backend/services/user"
	"os"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

func SetupRouter(db *gorm.DB) *gin.Engine {
	/* các thành phần như repo, service và controller chỉ được khởi tạo 1 lần
	khi khởi động project */

	openAlex := &http.Client{
		Timeout: 15 * time.Second,
	}

	mailto := strings.TrimSpace(os.Getenv("OPENALEX_MAILTO"))
	openAlexAPIKey := strings.TrimSpace(os.Getenv("OPENALEX_API_KEY"))

	// Khởi tạo các Repository
	userRepo := userrepo.NewRepository(db)
	roleRepo := rolerepo.NewRepository(db)
	dashRepo := dashrepo.NewRepository(db)
	researchRepo := rsdocumentrepo.NewRepository(db)
	catRepo := categoryrepo.NewRepository(db)
	projectRepo := projectrepo.NewRepository(db)
	taskRepo := taskrepo.NewRepository(db)
	paperRepo := paperrepo.NewRepository(db)
	adminRepo := adminrepo.NewRepository(db)
	aiRepo := airepo.NewRepository(db)
	qdrantClient := airepo.NewQdrantClient()
	geminiClient := airepo.NewGeminiClient()

	// Khởi tạo các Service
	userService := userservice.NewService(userRepo, roleRepo)
	dashService := dashservice.NewService(dashRepo, userRepo)
	externalRepo := rsdocumentrepo.NewExternalRepository(openAlex, mailto, openAlexAPIKey)
	researchService := rsservice.NewService(researchRepo, externalRepo, projectRepo)
	projectService := projectservice.NewService(projectRepo, catRepo, userRepo, roleRepo)
	taskService := taskservice.NewService(taskRepo, projectRepo)
	paperService := paperservice.NewService(paperRepo, projectRepo, researchRepo)
	adminService := adminservice.NewService(adminRepo, paperRepo, catRepo)
	aiService := aiservice.NewService(aiRepo, projectRepo, qdrantClient, geminiClient)
	researchService.SetDocumentIndexer(aiService)

	// Tự động khởi tạo Admin mặc định nếu DB chưa có Admin, kiểm tra schema phân quyền tài liệu & chuẩn hóa authors cũ
	initCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := userService.BootstrapDefaultAdmin(initCtx); err != nil {
		log.Printf("[Bootstrap Admin] Lỗi khởi tạo Admin mặc định: %v", err)
	}
	if err := researchRepo.EnsureVisibilitySchema(initCtx); err != nil {
		log.Printf("[Document Visibility Schema] Lỗi đồng bộ cột phân quyền tài liệu: %v", err)
	}
	if err := researchRepo.NormalizeLegacyAuthors(initCtx); err != nil {
		log.Printf("[Normalize Authors] Lỗi chuẩn hóa authors cũ: %v", err)
	}
	go taskService.StartBackgroundDeadlineReminderWorker()

	// Khởi tạo trước collection Qdrant ở nền (không chặn server nếu Docker chưa bật)
	go func() {
		qCtx, qCancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer qCancel()
		if err := aiService.EnsureQdrantReady(qCtx); err != nil {
			log.Printf("[Qdrant Init] Chưa kết nối được Qdrant tại startup (sẽ tự khởi tạo khi dùng AI RAG): %v", err)
		}
	}()

	// Khởi tạo các Controller
	userController := userctrl.NewController(userService)
	dashController := dashctrl.NewController(dashService)
	researchController := rsdocumentctrl.NewController(researchService)
	projectController := projectctrl.NewController(projectService)
	taskController := taskctrl.NewController(taskService)
	paperController := paperctrl.NewController(paperService)
	adminController := adminctrl.NewController(adminService)
	aiController := aictrl.NewController(aiService)

	router := gin.Default()
	router.Use(middleware.SecurityHeadersMiddleware())

	// --------------------------------------------------------------------------
	// [CƠ CHẾ]: Cấu hình CORS Whitelist chặt chẽ bảo vệ cookie auth_token (HttpOnly)
	// - Cách hoạt động : Chỉ cấp phép danh sách origin phát triển nội bộ và biến môi trường
	//                    CORS_ALLOWED_ORIGINS (phân tách bằng dấu phẩy)
	// - Lưu ý          : Bắt buộc đặt Vary: Origin khi trả Allow-Origin động theo request
	// --------------------------------------------------------------------------
	allowedOrigins := map[string]bool{
		"http://localhost:3000":   true,
		"http://127.0.0.1:3000":   true,
		"http://172.26.48.1:3000": true,
	}
	if extraOrigins := strings.TrimSpace(os.Getenv("CORS_ALLOWED_ORIGINS")); extraOrigins != "" {
		for _, item := range strings.Split(extraOrigins, ",") {
			if clean := strings.TrimSpace(item); clean != "" {
				allowedOrigins[clean] = true
			}
		}
	}

	router.Use(func(c *gin.Context) {
		origin := strings.TrimSpace(c.GetHeader("Origin"))
		c.Writer.Header().Set("Vary", "Origin")
		if origin != "" && allowedOrigins[origin] {
			c.Writer.Header().Set("Access-Control-Allow-Origin", origin)
			c.Writer.Header().Set("Access-Control-Allow-Credentials", "true")
		}
		c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		c.Writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		c.Writer.Header().Set("Access-Control-Expose-Headers", "Content-Disposition, X-Latex-Figures-Count, X-Latex-Warnings-Count")

		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
			return
		}

		c.Next()
	})

	// Middleware bảo vệ theo vai trò (ResearcherOnly tách khỏi AdminOnly)
	researcherGuard := middleware.ResearcherOnly(userRepo, roleRepo)
	adminGuard := middleware.AdminOnly(userRepo, roleRepo)
	authMiddleware := middleware.AuthMiddleware()

	// Bộ giới hạn tần suất (Rate Limit) bảo vệ các endpoint xác thực và AI Chat
	loginRateLimit := middleware.RateLimitMiddleware("auth_login", 10, time.Minute)
	otpRateLimit := middleware.RateLimitMiddleware("auth_otp", 5, time.Minute)
	aiChatRateLimit := middleware.RateLimitMiddleware("ai_chat", 20, time.Minute)
	pdfUploadRateLimit := middleware.RateLimitMiddleware("pdf_upload", 10, time.Minute)

	// Routes cho Auth & Hồ sơ cá nhân (đóng cổng tự đăng ký công khai; tài khoản nội bộ do Admin cấp)
	router.POST("/api/auth/login", loginRateLimit, userController.Login)
	router.POST("/api/auth/forgot-password", otpRateLimit, userController.ForgotPassword)
	router.POST("/api/auth/reset-password-otp", otpRateLimit, userController.ConfirmResetOTP)
	router.GET("/api/auth/me", authMiddleware, userController.GetMe)
	router.POST("/api/auth/logout", userController.Logout)
	router.PUT("/api/auth/profile", authMiddleware, userController.UpdateProfile)
	router.PUT("/api/auth/password", authMiddleware, userController.ChangePassword)

	// Routes Quản trị Hệ thống (chỉ dành riêng cho vai trò Admin, tách biệt dữ liệu nghiên cứu)
	adminGroup := router.Group("/api/admin", authMiddleware, adminGuard)
	{
		adminGroup.GET("/overview", adminController.GetOverview)
		adminGroup.GET("/users", adminController.ListUsers)
		adminGroup.POST("/users", adminController.CreateUser)
		adminGroup.PATCH("/users/:id/status", adminController.UpdateUserStatus)
		adminGroup.POST("/users/:id/reset-password", adminController.ResetUserPassword)

		adminGroup.GET("/templates", adminController.ListTemplates)
		adminGroup.POST("/templates", adminController.CreateTemplate)
		adminGroup.PUT("/templates/:id", adminController.UpdateTemplate)
		adminGroup.DELETE("/templates/:id", adminController.DeleteTemplate)

		adminGroup.GET("/categories", adminController.ListCategories)
		adminGroup.POST("/categories", adminController.CreateCategory)
		adminGroup.PUT("/categories/:id", adminController.UpdateCategory)
		adminGroup.DELETE("/categories/:id", adminController.DeleteCategory)
	}

	// Route for Dashboard (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	router.GET("/api/dashboard", authMiddleware, researcherGuard, dashController.LoadDashboard)

	// Routes for Categories & Paper Templates
	router.GET("/api/categories", projectController.GetCategories)
	router.GET("/api/templates", authMiddleware, researcherGuard, paperController.ListTemplates)

	// Routes for Quản lý Dự án (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	projects := router.Group("/api/projects", authMiddleware, researcherGuard)
	{
		// Đặt route tĩnh /invitations trước /:id để tránh xung đột tham số Gin
		projects.GET("/invitations", projectController.GetMyInvitations)
		projects.POST("/:id/invitation/accept", projectController.AcceptInvitation)
		projects.POST("/:id/invitation/decline", projectController.DeclineInvitation)

		projects.GET("", projectController.GetProjects)
		projects.POST("", projectController.CreateProject)
		projects.GET("/:id", projectController.GetProjectDetail)
		projects.PUT("/:id", projectController.UpdateProject)
		projects.DELETE("/:id", projectController.DeleteProject)
		projects.GET("/:id/members", projectController.GetProjectMembers)
		projects.POST("/:id/members", projectController.AddProjectMember)
		projects.PATCH("/:id/members/:userId/role", projectController.UpdateProjectMemberRole)
		projects.DELETE("/:id/members/:userId", projectController.RemoveProjectMember)

		// Quản lý tài liệu tham khảo của dự án (Reference Documents), Phân quyền 3 cấp & AI Vector RAG / Mindmap
		projects.GET("/:id/references", researchController.GetProjectReferences)
		projects.POST("/:id/references", researchController.SaveReferenceToProject)
		projects.POST("/:id/references/upload-pdf", pdfUploadRateLimit, researchController.UploadPDFReference)
		projects.PUT("/:id/references/:docId/visibility", researchController.UpdateDocumentVisibility)
		projects.DELETE("/:id/references/:docId", researchController.RemoveReferenceFromProject)
		projects.POST("/:id/references/sync-rag", aiController.SyncProjectReferences)
		projects.POST("/:id/references/:docId/sync-rag", aiController.SyncSingleReference)
		projects.POST("/:id/references/mindmap", aiChatRateLimit, aiController.GenerateProjectReferenceMindmap)

		// Quản lý công việc thành viên trong dự án (Project Tasks, Subtasks, Comments & Kanban)
		projects.GET("/:id/tasks", taskController.ListTasks)
		projects.POST("/:id/tasks", taskController.CreateTask)
		projects.POST("/:id/task-reminders", taskController.RemindProjectDeadlines)
		projects.PUT("/:id/tasks/:taskId", taskController.UpdateTask)
		projects.PUT("/:id/tasks/:taskId/status", taskController.UpdateTaskStatus)
		projects.POST("/:id/tasks/:taskId/media", taskController.AddTaskMedia)
		projects.DELETE("/:id/tasks/:taskId/media/:mediaId", taskController.DeleteTaskMedia)
		projects.POST("/:id/tasks/:taskId/subtasks", taskController.AddSubtask)
		projects.PATCH("/:id/tasks/:taskId/subtasks/:subtaskId/toggle", taskController.ToggleSubtask)
		projects.DELETE("/:id/tasks/:taskId/subtasks/:subtaskId", taskController.DeleteSubtask)
		projects.GET("/:id/tasks/:taskId/comments", taskController.ListComments)
		projects.POST("/:id/tasks/:taskId/comments", taskController.AddComment)
		projects.DELETE("/:id/tasks/:taskId/comments/:commentId", taskController.DeleteComment)

		// Quản lý bản thảo, phiên bản, trích dẫn & lịch sử chỉnh sửa (Paper / Version / Citation)
		projects.GET("/:id/papers", paperController.ListPapers)
		projects.POST("/:id/papers", paperController.CreatePaper)
		projects.GET("/:id/papers/:paperId", paperController.GetPaperDetail)
		projects.PUT("/:id/papers/:paperId", paperController.UpdatePaper)
		projects.DELETE("/:id/papers/:paperId", paperController.DeletePaper)
		projects.PUT("/:id/papers/:paperId/versions/:versionId", paperController.SaveVersionContent)
		projects.POST("/:id/papers/:paperId/versions", paperController.CreateVersionSnapshot)
		projects.GET("/:id/papers/:paperId/versions/:versionId", paperController.GetVersionDetail)
		projects.GET("/:id/papers/:paperId/history", paperController.GetPaperHistory)
		projects.GET("/:id/papers/:paperId/export-latex", paperController.ExportLaTeX)
		projects.POST("/:id/papers/:paperId/presence", paperController.TouchPresence)
		projects.POST("/:id/papers/:paperId/integrity-checks", paperController.StartIntegrityCheck)
		projects.GET("/:id/papers/:paperId/integrity-checks", paperController.ListIntegrityChecks)
		projects.GET("/:id/papers/:paperId/integrity-checks/:checkId", paperController.GetIntegrityCheck)
	}

	// Routes cho Tìm kiếm & Lưu Tài liệu (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	search := router.Group("/api/research", authMiddleware, researcherGuard)
	{
		search.GET("", researchController.SearchDocuments)
		search.GET("/files/:filename", researchController.StreamUploadedPDF)
		search.GET("/:id", researchController.GetDocumentDetail)
		search.POST("/reference", researchController.SaveReferenceToProject)
	}

	// Routes cho Trợ lý Nghiên cứu AI & Lịch sử hội thoại (chỉ Researcher ACTIVE)
	aiGroup := router.Group("/api/ai", authMiddleware, researcherGuard)
	{
		aiGroup.GET("/status", aiController.GetStatus)
		aiGroup.GET("/sessions", aiController.ListSessions)
		aiGroup.POST("/sessions", aiController.CreateSession)
		aiGroup.GET("/sessions/:id/messages", aiController.GetSessionMessages)
		aiGroup.DELETE("/sessions/:id", aiController.DeleteSession)
		aiGroup.POST("/chat", aiChatRateLimit, aiController.SendChat)
		aiGroup.POST("/paper-summary-brief", aiChatRateLimit, aiController.GeneratePaperSummaryBrief)
	}

	return router
}
