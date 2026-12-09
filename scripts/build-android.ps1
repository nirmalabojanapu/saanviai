$ErrorActionPreference = 'Stop'

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

$mainSource = Get-Content (Join-Path $projectRoot 'main.cjs') -Raw
$deepgramMatch = [regex]::Match($mainSource, '(?m)^\s*const\s+DEEPGRAM_API_KEY\s*=\s*(["''])(.*?)\1\s*;')
$anthropicMatch = [regex]::Match($mainSource, '(?m)^\s*const\s+ANTHROPIC_API_KEY\s*=\s*(["''])(.*?)\1\s*;')
if (-not $deepgramMatch.Success -or -not $anthropicMatch.Success) {
    throw 'Could not find both API key constants in main.cjs.'
}
$deepgramKey = $deepgramMatch.Groups[2].Value
$anthropicKey = $anthropicMatch.Groups[2].Value
if ([string]::IsNullOrWhiteSpace($deepgramKey) -or [string]::IsNullOrWhiteSpace($anthropicKey) -or
    $deepgramKey -match 'PASTE_|YOUR_|PLACEHOLDER' -or $anthropicKey -match 'PASTE_|YOUR_|PLACEHOLDER') {
    throw 'Set both API key constants in main.cjs before building the APK.'
}
$env:ANDROID_DEEPGRAM_API_KEY = $deepgramKey
$env:ANDROID_ANTHROPIC_API_KEY = $anthropicKey

$npm = Get-Command npm.cmd -ErrorAction Stop
& $npm.Source run build:android
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

$npx = Get-Command npx.cmd -ErrorAction Stop
& $npx.Source cap sync android
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}

$sdkRoot = $env:ANDROID_HOME
if (-not $sdkRoot) {
    $sdkRoot = $env:ANDROID_SDK_ROOT
}
if (-not $sdkRoot -and $env:LOCALAPPDATA) {
    $defaultSdk = Join-Path $env:LOCALAPPDATA 'Android\Sdk'
    if (Test-Path $defaultSdk) {
        $sdkRoot = $defaultSdk
    }
}
if (-not $sdkRoot -or -not (Test-Path $sdkRoot)) {
    throw 'Android SDK not found. Set ANDROID_HOME or ANDROID_SDK_ROOT to your SDK folder.'
}

$javaHome = $env:JAVA_HOME
$javac = if ($javaHome) { Join-Path $javaHome 'bin\javac.exe' } else { '' }
$javaVersion = if ($javac -and (Test-Path $javac)) { & $javac -version 2>&1 | Out-String } else { '' }
if ($javaVersion -notmatch 'javac 21\.') {
    $jdkRoots = @(
        (Join-Path $env:ProgramFiles 'Eclipse Adoptium'),
        (Join-Path $env:ProgramFiles 'Java')
    )
    $java21 = $null
    foreach ($root in $jdkRoots) {
        if (Test-Path $root) {
            $java21 = Get-ChildItem $root -Directory | Where-Object { $_.Name -like 'jdk-21*' } | Select-Object -First 1
            if ($java21) { break }
        }
    }
    if (-not $java21) {
        throw 'JDK 21 is required. Install JDK 21 or set JAVA_HOME to its installation folder.'
    }
    $javaHome = $java21.FullName
}

$env:JAVA_HOME = $javaHome
$env:Path = "$(Join-Path $javaHome 'bin');$env:Path"
$env:ANDROID_HOME = $sdkRoot
$env:ANDROID_SDK_ROOT = $sdkRoot

Set-Location (Join-Path $projectRoot 'android')
& .\gradlew.bat assembleDebug
if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
}
