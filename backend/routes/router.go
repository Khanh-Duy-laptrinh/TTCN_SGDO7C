package routes

import (
	"net/http"
	dashctrl "openresearch-backend/controllers/dashboard"
	projectctrl "openresearch-backend/controllers/project"
	rsdocumentctrl "openresearch-backend/controllers/rsdocument"
	taskctrl "openresearch-backend/controllers/task"
	userctrl "openresearch-backend/controllers/user"
	"openresearch-backend/middleware"
	categoryrepo "openresearch-backend/repo/category"
	dashrepo "openresearch-backend/repo/dashboard"
	projectrepo "openresearch-backend/repo/project"
	rolerepo "openresearch-backend/repo/role"
	rsdocumentrepo "openresearch-backend/repo/rsdocument"
	taskrepo "openresearch-backend/repo/task"
	userrepo "openresearch-backend/repo/user"
	dashservice "openresearch-backend/services/dashboard"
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

	mailto := os.Getenv("OPENALEX_MAILTO")

	// Khởi tạo các Repository
	userRepo := userrepo.NewRepository(db)
	roleRepo := rolerepo.NewRepository(db)
	dashRepo := dashrepo.NewRepository(db)
	researchRepo := rsdocumentrepo.NewRepository(db)
	catRepo := categoryrepo.NewRepository(db)
	projectRepo := projectrepo.NewRepository(db)
	taskRepo := taskrepo.NewRepository(db)

	// Khởi tạo các Service
	userService := userservice.NewService(userRepo, roleRepo)
	dashService := dashservice.NewService(dashRepo, userRepo)
	externalRepo := rsdocumentrepo.NewExternalRepository(openAlex, mailto)
	researchService := rsservice.NewService(researchRepo, externalRepo, projectRepo)
	projectService := projectservice.NewService(projectRepo, catRepo, userRepo, roleRepo)
	taskService := taskservice.NewService(taskRepo, projectRepo)

	// Khởi tạo các Controller
	userController := userctrl.NewController(userService)
	dashController := dashctrl.NewController(dashService)
	researchController := rsdocumentctrl.NewController(researchService)
	projectController := projectctrl.NewController(projectService)
	taskController := taskctrl.NewController(taskService)

	router := gin.Default()

	// --------------------------------------------------------------------------
	// [CƠ CHẾ]: Cấu hình CORS Whitelist chặt chẽ bảo vệ cookie auth_token (HttpOnly)
	// - Cách hoạt động : Chỉ cấp phép danh sách origin phát triển nội bộ và biến môi trường
	//                    CORS_ALLOWED_ORIGINS (phân tách bằng dấu phẩy)
	// - Lưu ý          : Bắt buộc đặt Vary: Origin khi trả Allow-Origin động theo request
	// --------------------------------------------------------------------------
	allowedOrigins := map[string]bool{
		"http://localhost:3000":    true,
		"http://127.0.0.1:3000":    true,
		"http://172.26.48.1:3000":  true,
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

		if c.Request.Method == "OPTIONS" {
			c.AbortWithStatus(204)
			return
		}

		c.Next()
	})

	// Middleware chung bảo vệ các endpoint thuộc không gian nghiên cứu (ACTIVE + không phải Admin)
	researcherGuard := middleware.ResearcherOnly(userRepo, roleRepo)
	authMiddleware := middleware.AuthMiddleware()

	// Routes cho Auth
	router.POST("/api/auth/register", userController.Register)
	router.POST("/api/auth/login", userController.Login)
	router.GET("/api/auth/me", authMiddleware, userController.GetMe)
	router.POST("/api/auth/logout", userController.Logout)

	// Route for Dashboard (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	router.GET("/api/dashboard", authMiddleware, researcherGuard, dashController.LoadDashboard)

	// Routes for Categories
	router.GET("/api/categories", projectController.GetCategories)

	// Routes for Quản lý Dự án (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	projects := router.Group("/api/projects", authMiddleware, researcherGuard)
	{
		projects.GET("", projectController.GetProjects)
		projects.POST("", projectController.CreateProject)
		projects.GET("/:id", projectController.GetProjectDetail)
		projects.PUT("/:id", projectController.UpdateProject)
		projects.DELETE("/:id", projectController.DeleteProject)
		projects.GET("/:id/members", projectController.GetProjectMembers)
		projects.POST("/:id/members", projectController.AddProjectMember)
		projects.DELETE("/:id/members/:userId", projectController.RemoveProjectMember)

		// Quản lý tài liệu tham khảo của dự án (Reference Documents)
		projects.GET("/:id/references", researchController.GetProjectReferences)
		projects.POST("/:id/references", researchController.SaveReferenceToProject)
		projects.DELETE("/:id/references/:docId", researchController.RemoveReferenceFromProject)

		// Quản lý công việc thành viên trong dự án (Project Tasks, Subtasks, Comments & Kanban)
		projects.GET("/:id/tasks", taskController.ListTasks)
		projects.POST("/:id/tasks", taskController.CreateTask)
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
	}

	// Routes cho Tìm kiếm & Lưu Tài liệu (yêu cầu đăng nhập + tài khoản Researcher ACTIVE)
	search := router.Group("/api/research", authMiddleware, researcherGuard)
	{
		search.GET("", researchController.SearchDocuments)
		search.GET("/:id", researchController.GetDocumentDetail)
		search.POST("/reference", researchController.SaveReferenceToProject)
	}

	return router
}
