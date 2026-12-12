@echo off
setlocal
cd /d "%~dp0"

where pnpm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] pnpm is not available. Install Node.js with Corepack or install pnpm, then run this launcher again.
  pause
  exit /b 1
)

if not exist "node_modules\.modules.yaml" (
  echo Installing project dependencies with the frozen lockfile...
  call pnpm install --frozen-lockfile
  if errorlevel 1 (
    echo [ERROR] Dependency installation failed. Check the pnpm output and network access, then try again.
    pause
    exit /b 1
  )
)

call pnpm garden
if errorlevel 1 (
  echo.
  echo [ERROR] The planner exited with an error. Check the output above and confirm port 5180 is free.
  pause
  exit /b 1
)

endlocal
