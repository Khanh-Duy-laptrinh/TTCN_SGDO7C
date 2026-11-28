.PHONY: dev frontend backend

dev:
	powershell -NoProfile -ExecutionPolicy Bypass -Command "Start-Process powershell -ArgumentList @('-NoExit','-Command','Set-Location -LiteralPath ''$(CURDIR)\backend''; go run .\cmd\server\main.go')"
	npm run dev

frontend:
	npm run dev

backend:
	cd backend && go run .\cmd\server\main.go
