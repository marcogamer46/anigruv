param(
    [switch]$FromSource,
    [switch]$WebOnly
)

$ErrorActionPreference = "Stop"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Repo = "marcogamer46/anigruv"
$RepoUrl = "https://github.com/$Repo.git"
$BaseDir = Join-Path $env:LOCALAPPDATA "AniGruv"
$AppDir = Join-Path $BaseDir "app"
$LauncherPath = Join-Path $BaseDir "anigruv.cmd"

function Write-Info {
    param([string]$Message)
    Write-Host "[AniGruv] $Message" -ForegroundColor Yellow
}

function Test-Cmd {
    param([string]$Name)
    return [bool](Get-Command $Name -ErrorAction SilentlyContinue)
}

function Create-DesktopShortcut {
    param(
        [string]$TargetPath,
        [string]$WorkingDir
    )
    $Desktop = [Environment]::GetFolderPath("Desktop")
    $ShortcutPath = Join-Path $Desktop "AniGruv.lnk"
    $WshShell = New-Object -ComObject WScript.Shell
    $Shortcut = $WshShell.CreateShortcut($ShortcutPath)
    $Shortcut.TargetPath = $TargetPath
    $Shortcut.WorkingDirectory = $WorkingDir
    $Shortcut.Description = "AniGruv - Gruvbox Anime GUI"
    $Shortcut.Save()
    Write-Info "Created Desktop shortcut at $ShortcutPath"
}

function Try-InstallRelease {
    $ApiUrl = "https://api.github.com/repos/$Repo/releases/latest"
    try {
        $Release = Invoke-RestMethod -Uri $ApiUrl -Headers @{ "User-Agent" = "AniGruv-Installer" } -TimeoutSec 10
    } catch {
        return $false
    }

    if (-not $Release -or -not $Release.assets) {
        return $false
    }

    $Asset = $Release.assets | Where-Object { $_.name -match '\.(exe|msi)$' } | Select-Object -First 1
    if (-not $Asset) {
        return $false
    }

    $DownloadPath = Join-Path $env:TEMP $Asset.name
    Write-Info "Downloading $($Asset.name)..."
    Invoke-WebRequest -Uri $Asset.browser_download_url -OutFile $DownloadPath
    Write-Info "Launching AniGruv installer..."
    Start-Process -FilePath $DownloadPath -Wait
    Write-Info "AniGruv desktop installation complete."
    return $true
}

function Ensure-Tool {
    param(
        [string]$CommandName,
        [string]$WingetId,
        [string]$FriendlyName
    )
    if (Test-Cmd $CommandName) {
        return
    }
    if (Test-Cmd "winget") {
        Write-Info "$FriendlyName not found. Installing via winget..."
        winget install -e --id $WingetId --accept-source-agreements --accept-package-agreements
        $env:Path = [System.Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path", "User")
    }
    if (-not (Test-Cmd $CommandName)) {
        throw "$FriendlyName is required. Please install it and re-run this script."
    }
}

function Install-FromSource {
    Ensure-Tool -CommandName "git" -WingetId "Git.Git" -FriendlyName "Git"
    Ensure-Tool -CommandName "node" -WingetId "OpenJS.NodeJS.LTS" -FriendlyName "Node.js 22 LTS"

    New-Item -ItemType Directory -Force -Path $BaseDir | Out-Null

    if (Test-Path (Join-Path $AppDir ".git")) {
        Write-Info "Updating AniGruv source in $AppDir..."
        git -C $AppDir pull --ff-only origin main
    } else {
        Write-Info "Cloning $RepoUrl into $AppDir..."
        if (Test-Path $AppDir) {
            Remove-Item -Recurse -Force $AppDir
        }
        git clone --depth 1 $RepoUrl $AppDir
    }

    Push-Location $AppDir
    try {
        Write-Info "Installing dependencies and building AniGruv..."
        npm install --no-audit --no-fund
        npm run build

        if (-not $WebOnly -and (Test-Cmd "cargo")) {
            Write-Info "Rust toolchain detected. Building native Windows .exe installer..."
            npx tauri build
            $ExeAsset = Get-ChildItem -Path (Join-Path $AppDir "src-tauri\target\release\bundle\nsis") -Filter "*.exe" -ErrorAction SilentlyContinue | Select-Object -First 1
            if ($ExeAsset) {
                Write-Info "Running built installer $($ExeAsset.Name)..."
                Start-Process -FilePath $ExeAsset.FullName -Wait
                return
            }
        }
    } finally {
        Pop-Location
    }

    $LauncherContent = @"
@echo off
cd /d "$AppDir"
set NODE_ENV=production
if "%ANIGRUV_PORT%"=="" set ANIGRUV_PORT=3000
if exist "node_modules\.bin\tsx.cmd" (
  start "" /b cmd /c "node_modules\.bin\tsx.cmd server.ts > anigruv.log 2>&1"
) else (
  start "" /b cmd /c "node server.ts > anigruv.log 2>&1"
)
timeout /t 2 /nobreak >nul
start "" "http://localhost:%ANIGRUV_PORT%"
"@
    Set-Content -Path $LauncherPath -Value $LauncherContent -Encoding ASCII
    Create-DesktopShortcut -TargetPath $LauncherPath -WorkingDir $AppDir
    Write-Info "Installed AniGruv launcher at $LauncherPath"
}

if (-not $FromSource -and -not $WebOnly) {
    if (Try-InstallRelease) {
        exit 0
    }
    Write-Info "No published GitHub release asset found yet; installing from source..."
}

Install-FromSource
Write-Info "Done! Double-click the AniGruv Desktop shortcut or run '$LauncherPath' to launch."
