.PHONY: dev frontend backend qdrant qdrant-down

dev:
	-docker compose up -d qdrant
	powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -ArgumentList @('-NoExit','-Command','Set-Location -LiteralPath ''$(CURDIR)\backend''; go run .\cmd\server\main.go')"
	npm run dev

frontend:
	npm run dev

backend:
	cd backend && go run .\cmd\server\main.go

qdrant:
	docker compose up -d qdrant

qdrant-down:
	docker compose stop qdrant
