package main

import (
	"log"
	"openresearch-backend/configs"
	"openresearch-backend/routes"
	"os"
	"strings"

	"github.com/gin-gonic/gin"
	"github.com/joho/godotenv"
)

func main() {
	err := godotenv.Load(".env")
	if err != nil {
		err = godotenv.Load("../../.env")
	}
	if err != nil {
		log.Printf("Không tìm thấy file .env, sử dụng biến môi trường hệ thống")
	}

	// Hỗ trợ chuyển chế độ GIN_MODE (vd: release khi triển khai thực tế)
	// Hỗ trợ chuyển chế độ GIN_MODE (vd: release khi triển khai thực tế)
	if mode := strings.TrimSpace(os.Getenv("GIN_MODE")); mode != "" {
		gin.SetMode(mode)
	}

	db := configs.ConnectMySQL()

	router := routes.SetupRouter(db)

	log.Println("Backend đang chạy tại http://localhost:8080")
	if err := router.Run(":8080"); err != nil {
		log.Fatal(err)
	}
}
