# Records the SynPhoNeo promo footage from the real Windows app on the fixture NAS.
#
#   powershell.exe -NoProfile -ExecutionPolicy Bypass -File tools/promo/record-promo.ps1
#   powershell.exe ... -File tools/promo/record-promo.ps1 -Only timeline
#   powershell.exe ... -File tools/promo/record-promo.ps1 -DryRun
#
# The live NAS asks for a two-step verification code, so the app signs in to the
# local fixture NAS (client-nsh/test/.visual/mock_dsm.py) with 60 real, freely
# licensed photos from docs/sample-library.md (tools/promo/fetch_photos.py).
# The app is the real app in a real window; only the network side is a fixture.
#
# Each take is a real screen recording of the app's client area with ffmpeg
# gdigrab, 24 fps, the pointer drawn, driven by real Windows pointer and keyboard
# input. The raw takes go to %TEMP%/synphoneo-promo/raw; tools/promo/compose_promo.py
# adds the brand intro, captions, outro and encodes the final video.
#
# Safety: the app is topmost at the desktop's corner for the takes; the pointer,
# front window, legacy config and environment are put back at the end. A failed
# take stops the script and leaves the raw files already recorded.

param(
  [int]$Port = 8794,
  [int]$MockPort = 8795,
  [string]$RawDir = "",
  [string]$ThumbsDir = "",
  [string]$Only = "",
  [switch]$DryRun,
  [switch]$SkipFetch
)

$ErrorActionPreference = "Continue"
$root = Resolve-Path (Join-Path $PSScriptRoot "../..")
$client = Join-Path $root "client-nsh"
$temp = Join-Path ([System.IO.Path]::GetTempPath()) "synphoneo-promo"
if ($RawDir -eq "") { $RawDir = Join-Path $temp "raw" }
if ($ThumbsDir -eq "") { $ThumbsDir = Join-Path $temp "thumbs" }
New-Item -ItemType Directory -Force -Path $RawDir | Out-Null
New-Item -ItemType Directory -Force -Path $temp | Out-Null

if (-not $SkipFetch) {
  Write-Host "[promo] fetching the real sample photos"
  & python (Join-Path $root "tools/promo/fetch_photos.py") --out $ThumbsDir
  if ($LASTEXITCODE -ne 0) { throw "fetch_photos.py failed" }
}

Add-Type @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public struct RECT { public int Left, Top, Right, Bottom; }
public struct POINT { public int X, Y; }
public static class Native {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, int extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, int extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hwnd, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref POINT p);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
}
"@
[Native]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Pause([int]$ms) { Start-Sleep -Milliseconds $ms }

function Title-Of([IntPtr]$h) {
  $sb = New-Object System.Text.StringBuilder 256
  [Native]::GetWindowText($h, $sb, 256) | Out-Null
  return $sb.ToString()
}

function Find-App {
  for ($i = 0; $i -lt 60; $i++) {
    $proc = Get-Process | Where-Object { $_.MainWindowTitle -eq "SynPhoNeo" } | Select-Object -First 1
    if ($proc) { return $proc }
    Start-Sleep -Milliseconds 500
  }
  throw "the app window did not appear"
}

# --- fixture NAS and the app's temporary profile --------------------------------
$existing = Get-Process | Where-Object { $_.MainWindowTitle -eq "SynPhoNeo" } | Select-Object -First 1
if ($existing) { throw "a SynPhoNeo window is already open; close it before recording" }

$savedAppData = $env:APPDATA
$savedLocalAppData = $env:LOCALAPPDATA
$profileDir = Join-Path $temp "profile"
$appData = Join-Path $profileDir "appdata"
$localAppData = Join-Path $profileDir "local"
$configDir = Join-Path $appData "io.github.lsj5031.synphoneo"
$legacy = Join-Path $client "nas.config.json"
$legacyBackup = Join-Path $temp "nas.config.json.legacy"
$mock = $null
$app = $null
$started = $false
$legacyMoved = $false
$startCursor = New-Object POINT
[Native]::GetCursorPos([ref]$startCursor) | Out-Null
$startForeground = [Native]::GetForegroundWindow()

function Restore-All {
  if ($script:recorder -and -not $script:recorder.HasExited) {
    try { $script:recorder.Kill(); $script:recorder.WaitForExit(4000) | Out-Null } catch {}
    $script:recorder = $null
  }
  if ($script:app -and $script:started) {
    try {
      $script:app.Refresh()
      if (-not $script:app.HasExited) {
        $script:app.CloseMainWindow() | Out-Null
        Pause 800
        if (-not $script:app.HasExited) { $script:app.Kill() }
      }
    } catch {}
  }
  if ($script:mock) {
    try { if (-not $script:mock.HasExited) { $script:mock.Kill() } } catch {}
    $script:mock = $null
  }
  if ($script:legacyMoved) {
    if (Test-Path $script:legacy) { Remove-Item -Force $script:legacy }
    if (Test-Path $script:legacyBackup) { Move-Item -Force $script:legacyBackup $script:legacy }
    $script:legacyMoved = $false
  }
  if ($script:hwnd -and $script:hwnd -ne [IntPtr]::Zero) {
    try { [Native]::SetWindowPos($script:hwnd, [IntPtr](-2), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010) | Out-Null } catch {}
  }
  [Native]::SetCursorPos($script:startCursor.X, $script:startCursor.Y) | Out-Null
  if ($script:startForeground -ne [IntPtr]::Zero) { [Native]::SetForegroundWindow($script:startForeground) | Out-Null }
  if ($null -ne $script:savedAppData) { $env:APPDATA = $script:savedAppData } else { Remove-Item Env:APPDATA -ErrorAction SilentlyContinue }
  if ($null -ne $script:savedLocalAppData) { $env:LOCALAPPDATA = $script:savedLocalAppData } else { Remove-Item Env:LOCALAPPDATA -ErrorAction SilentlyContinue }
}

try {
  # Restore a backup left by an interrupted run before taking a new one.
  if (Test-Path $legacyBackup) {
    if (Test-Path $legacy) { Remove-Item -Force $legacy }
    Move-Item -Force $legacyBackup $legacy
  }
  if (Test-Path $legacy) {
    Move-Item -Force $legacy $legacyBackup
    $legacyMoved = $true
  }
  Remove-Item -Recurse -Force $profileDir -ErrorAction SilentlyContinue
  New-Item -ItemType Directory -Force -Path $configDir | Out-Null
  New-Item -ItemType Directory -Force -Path $localAppData | Out-Null
  $config = @{
    url = "http://127.0.0.1:$MockPort"
    account = "home"
    plaintextHosts = @("127.0.0.1:$MockPort")
  } | ConvertTo-Json
  # UTF-8 without a BOM: the app's JSON reader refuses a BOM.
  [System.IO.File]::WriteAllText((Join-Path $configDir "nas.config.json"), $config, (New-Object System.Text.UTF8Encoding($false)))
  $env:APPDATA = $appData
  $env:LOCALAPPDATA = $localAppData

  $mockLog = Join-Path $temp "mock.log"
  $mockErr = Join-Path $temp "mock.err"
  Write-Host "[promo] starting the fixture NAS on 127.0.0.1:$MockPort"
  $mock = Start-Process -FilePath "python" -ArgumentList @(
    "test/.visual/mock_dsm.py", "--port", "$MockPort", "--scenario", "normal", "--thumbs", $ThumbsDir
  ) -WorkingDirectory $client -WindowStyle Hidden -RedirectStandardOutput $mockLog -RedirectStandardError $mockErr -PassThru
  for ($i = 0; $i -lt 40; $i++) {
    if ((Test-Path $mockLog) -and ((Get-Content $mockLog -Raw -ErrorAction SilentlyContinue) -match "mock DSM")) { break }
    Pause 250
  }

  Write-Host "[promo] starting the real app on the fixture NAS"
  $app = Start-Process -FilePath "nsh" -ArgumentList @("run", "--target", "windows", "--port", "$Port") -WorkingDirectory $client -WindowStyle Hidden -PassThru
  $started = $true
  $app = Find-App
  Pause 3500

  function Run-Test([string]$file) {
    Push-Location $client
    try { $out = & nsh test $file "--attach=$Port" 2>&1 | Out-String }
    finally { Pop-Location }
    return $out
  }

  Write-Host "[promo] prep: sign in, timeline, 1280 x 720"
  $prep = Run-Test "test/.promo/prep.test.tsx"
  if ($prep -notmatch "\[promo\] ready") {
    Write-Host $prep
    throw "the prep test did not finish"
  }
  $rects = @{}
  foreach ($line in ($prep -split "`n")) {
    if ($line -match "\[promo\] rect ([\w-]+) (\d+) (\d+) (\d+) (\d+)") {
      $rects[$Matches[1]] = @{ X = [int]$Matches[2]; Y = [int]$Matches[3]; W = [int]$Matches[4]; H = [int]$Matches[5] }
    }
  }
  foreach ($need in @("tile", "tile2", "grid", "search", "album-cover")) {
    if (-not $rects.ContainsKey($need)) {
      Write-Host $prep
      throw "the prep did not report the $need point"
    }
  }

  $app.Refresh()
  $hwnd = $app.MainWindowHandle
  [Native]::ShowWindow($hwnd, 9) | Out-Null
  [Native]::SetWindowPos($hwnd, [IntPtr](-1), 0, 0, 0, 0, 0x0001) | Out-Null
  Pause 600
  $dpi = [Native]::GetDpiForWindow($hwnd)
  $scale = $dpi / 96.0
  $clientRect = New-Object RECT
  $origin = New-Object POINT

  function Refresh-Client {
    [Native]::GetClientRect($script:hwnd, [ref]$script:clientRect) | Out-Null
    $script:origin.X = 0
    $script:origin.Y = 0
    [Native]::ClientToScreen($script:hwnd, [ref]$script:origin) | Out-Null
    $script:cw = $script:clientRect.Right - $script:clientRect.Left
    $script:ch = $script:clientRect.Bottom - $script:clientRect.Top
  }
  Refresh-Client
  $cw = $script:cw
  $ch = $script:ch
  Write-Host "[promo] client ${cw}x${ch} px at $($origin.X),$($origin.Y), scale $scale"

  function To-Screen([double]$x, [double]$y) {
    return @([int][Math]::Round($origin.X + $x * $scale), [int][Math]::Round($origin.Y + $y * $scale))
  }

  function Point-Inside([double]$x, [double]$y, [string]$what) {
    $p = To-Screen $x $y
    if ($p[0] -lt $origin.X + 2 -or $p[0] -gt $origin.X + $cw - 2 -or
        $p[1] -lt $origin.Y + 2 -or $p[1] -gt $origin.Y + $ch - 2) {
      throw "abort: the $what point ($x, $y) is outside the app window; nothing more was sent"
    }
    return $p
  }

  function Assert-App([string]$step) {
    $fg = [Native]::GetForegroundWindow()
    $title = Title-Of $fg
    if ($fg -ne $hwnd -or $title -ne "SynPhoNeo") {
      throw "abort: before $step the front window is '$title', not the app; the take stopped"
    }
  }

  function Assert-Pointer-Inside([string]$what) {
    $p = New-Object POINT
    [Native]::GetCursorPos([ref]$p) | Out-Null
    if ($p.X -lt $origin.X -or $p.X -gt $origin.X + $cw -or $p.Y -lt $origin.Y -or $p.Y -gt $origin.Y + $ch) {
      throw "abort: the pointer is outside the app window before $what; nothing more was sent"
    }
  }

  function Move-Smooth([double]$x, [double]$y, [int]$ms = 500, [double]$bend = 0.0) {
    $to = Point-Inside $x $y "pointer"
    $from = New-Object POINT
    [Native]::GetCursorPos([ref]$from) | Out-Null
    $dx = $to[0] - $from.X
    $dy = $to[1] - $from.Y
    $script:bendSide = -$script:bendSide
    $bendPx = $bend * [Math]::Sqrt($dx * $dx + $dy * $dy) * $script:bendSide
    $nx = 0.0
    $ny = 0.0
    if ([Math]::Abs($dx) + [Math]::Abs($dy) -gt 0) {
      $nx = -$dy / [Math]::Sqrt($dx * $dx + $dy * $dy)
      $ny = $dx / [Math]::Sqrt($dx * $dx + $dy * $dy)
    }
    $steps = [Math]::Max(8, [int]($ms / 16))
    for ($i = 1; $i -le $steps; $i++) {
      $t = $i / $steps
      $e = if ($t -lt 0.5) { 2 * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 2) / 2 }
      $arc = [Math]::Sin([Math]::PI * $e) * $bendPx
      $px = [int]($from.X + $dx * $e + $nx * $arc)
      $py = [int]($from.Y + $dy * $e + $ny * $arc)
      [Native]::SetCursorPos($px, $py) | Out-Null
      Start-Sleep -Milliseconds 16
    }
    [Native]::SetCursorPos($to[0], $to[1]) | Out-Null
  }

  function Click([double]$x, [double]$y) {
    Assert-App "the click at $x,$y"
    $to = Point-Inside $x $y "click"
    [Native]::SetCursorPos($to[0], $to[1]) | Out-Null
    Pause 40
    [Native]::mouse_event(0x0002, 0, 0, 0, 0)
    Pause 60
    [Native]::mouse_event(0x0004, 0, 0, 0, 0)
    Pause 120
  }

  function Double-Click([double]$x, [double]$y) {
    Assert-App "the double click at $x,$y"
    $to = Point-Inside $x $y "double click"
    [Native]::SetCursorPos($to[0], $to[1]) | Out-Null
    Pause 40
    [Native]::mouse_event(0x0002, 0, 0, 0, 0)
    Pause 45
    [Native]::mouse_event(0x0004, 0, 0, 0, 0)
    Pause 70
    [Native]::mouse_event(0x0002, 0, 0, 0, 0)
    Pause 45
    [Native]::mouse_event(0x0004, 0, 0, 0, 0)
    Pause 120
  }

  function Wheel-Momentum([int]$notches, [int]$ms) {
    Assert-App "the wheel ($notches notches)"
    Assert-Pointer-Inside "the wheel"
    $dir = if ($notches -lt 0) { -120 } else { 120 }
    $n = [Math]::Abs($notches)
    $sent = 0.0
    for ($i = 0; $i -lt $n; $i++) {
      [Native]::mouse_event(0x0800, 0, 0, $dir, 0)
      $next = $ms * [Math]::Pow(($i + 1) / $n, 1.7)
      $wait = [int][Math]::Max(12, $next - $sent)
      $sent = $next
      Start-Sleep -Milliseconds $wait
    }
  }

  function Key([int]$vk, [int]$ms = 60) {
    Assert-App "the key 0x$($vk.ToString('X2'))"
    [Native]::keybd_event([byte]$vk, 0, 0, 0)
    Start-Sleep -Milliseconds 40
    [Native]::keybd_event([byte]$vk, 0, 2, 0)
    Start-Sleep -Milliseconds $ms
  }

  function Key-With([int]$mod, [int]$vk) {
    Assert-App "the key with 0x$($mod.ToString('X2')) 0x$($vk.ToString('X2'))"
    [Native]::keybd_event([byte]$mod, 0, 0, 0)
    Start-Sleep -Milliseconds 30
    [Native]::keybd_event([byte]$vk, 0, 0, 0)
    Start-Sleep -Milliseconds 30
    [Native]::keybd_event([byte]$vk, 0, 2, 0)
    Start-Sleep -Milliseconds 30
    [Native]::keybd_event([byte]$mod, 0, 2, 0)
    Start-Sleep -Milliseconds 40
  }

  function Type-Text([string]$text, [int]$ms = 90) {
    foreach ($ch in $text.ToCharArray()) {
      if ($ch -eq "_") {
        Key-With 0x10 0xBD
        Start-Sleep -Milliseconds $ms
        continue
      }
      $vk = switch ($ch) {
        "-" { 0xBD }
        "." { 0xBE }
        "/" { 0xBF }
        default { [int][char]([string]$ch).ToUpper() }
      }
      Key $vk $ms
    }
  }

  $script:bendSide = 1.0
  $script:recorder = $null
  $script:clock = $null

  function Start-Take([string]$file) {
    $script:capture = @(
      "-y", "-f", "gdigrab", "-framerate", "24",
      "-offset_x", "$($origin.X)", "-offset_y", "$($origin.Y)",
      "-video_size", "${cw}x${ch}", "-draw_mouse", "1",
      "-use_wallclock_as_timestamps", "1",
      "-i", "desktop",
      "-t", "30",
      "-c:v", "libx264", "-preset", "ultrafast", "-crf", "14", "-pix_fmt", "yuv420p",
      $file
    )
    if (-not $DryRun) {
      $script:recorder = Start-Process -FilePath "ffmpeg" -ArgumentList $script:capture -WindowStyle Hidden -PassThru
      $script:clock = [System.Diagnostics.Stopwatch]::StartNew()
      Pause 900
    }
  }

  function Stop-Take {
    if (-not $script:clock) { return 0 }
    $seconds = [Math]::Max(4, [Math]::Round($script:clock.Elapsed.TotalSeconds - 0.5, 2))
    $script:clock.Stop()
    $script:clock = $null
    Start-Sleep -Milliseconds 3200
    if ($script:recorder) {
      if (-not $script:recorder.HasExited) {
        $script:recorder.Kill()
        $script:recorder.WaitForExit(4000) | Out-Null
      }
      $script:recorder = $null
      Pause 600
    }
    return $seconds
  }

  function Focus-App {
    [Native]::ShowWindow($hwnd, 9) | Out-Null
    [Native]::SetWindowPos($hwnd, [IntPtr](-1), 0, 0, 0, 0, 0x0001) | Out-Null
    Pause 250
    if ([Native]::GetForegroundWindow() -ne $hwnd) {
      # Windows only lets the foreground process hand over the foreground; a tap of
      # Alt lifts that lock for this call.
      [Native]::keybd_event(0x12, 0, 0, 0)
      [Native]::SetForegroundWindow($hwnd) | Out-Null
      [Native]::keybd_event(0x12, 0, 2, 0)
      Pause 350
    }
    if ([Native]::GetForegroundWindow() -ne $hwnd) {
      # A real click on the app's empty toolbar space activates it.
      $p = To-Screen 640 46
      [Native]::SetCursorPos($p[0], $p[1]) | Out-Null
      Pause 60
      [Native]::mouse_event(0x0002, 0, 0, 0, 0)
      Pause 60
      [Native]::mouse_event(0x0004, 0, 0, 0, 0)
      Pause 350
    }
    Assert-App "the take"
    # One real click on empty toolbar space gives the app the keyboard and clears
    # any focus ring left on a tile by the prep test.
    Click 640 46
    Pause 300
    [Native]::SetCursorPos($origin.X + $cw - 40, $origin.Y + $ch + 24) | Out-Null
    Pause 200
  }

  function Reset-App {
    $out = Run-Test "test/.promo/reset.test.tsx"
    if ($out -notmatch "\[promo\] reset") {
      Write-Host $out
      throw "the reset test did not finish"
    }
    Refresh-Client
    Focus-App
  }

  $tile = $rects["tile2"]
  $tileX = $tile.X + $tile.W / 2
  $tileY = $tile.Y + $tile.H / 2
  $search = $rects["search"]
  $searchX = $search.X + $search.W / 2
  $searchY = $search.Y + $search.H / 2
  $cover = $rects["album-cover"]
  $coverX = $cover.X + $cover.W / 2
  $coverY = $cover.Y + $cover.H / 2

  $takes = @{}
  function Want([string]$name) { return ($Only -eq "" -or $Only -eq $name) }

  if (Want "timeline") {
    Write-Host "[promo] take: timeline"
    Reset-App
    $file = Join-Path $RawDir "timeline.mkv"
    Start-Take $file
    Move-Smooth 560 380 420 0.04
    Pause 150
    Wheel-Momentum -14 1100
    Pause 500
    Wheel-Momentum -4 320
    Pause 700
    Move-Smooth 900 300 400 0.04
    Pause 800
    $takes["timeline"] = Stop-Take
  }

  if (Want "lightbox") {
    Write-Host "[promo] take: lightbox"
    Reset-App
    $file = Join-Path $RawDir "lightbox.mkv"
    Start-Take $file
    Move-Smooth $tileX $tileY 420 0.03
    Pause 250
    Click $tileX $tileY
    Pause 1500
    Move-Smooth 640 360 380 0.02
    Pause 250
    Double-Click 640 360
    Pause 1000
    Key 0x30 0
    Pause 800
    Key 0x1B 0
    Pause 900
    $takes["lightbox"] = Stop-Take
  }

  if (Want "album") {
    Write-Host "[promo] take: album"
    $out = Run-Test "test/.promo/album-list.test.tsx"
    if ($out -notmatch "\[promo\] album-list") {
      Write-Host $out
      throw "the album-list test did not finish"
    }
    Refresh-Client
    Focus-App
    $file = Join-Path $RawDir "album.mkv"
    Start-Take $file
    Move-Smooth $coverX $coverY 500 0.04
    Pause 300
    Click $coverX $coverY
    Pause 1900
    Move-Smooth 560 380 400 0.04
    Pause 200
    Wheel-Momentum -8 700
    Pause 900
    Move-Smooth 900 300 400 0.04
    Pause 700
    $takes["album"] = Stop-Take
  }

  if (Want "search") {
    Write-Host "[promo] take: search"
    Reset-App
    $file = Join-Path $RawDir "search.mkv"
    Start-Take $file
    Move-Smooth $searchX $searchY 350 0.03
    Pause 200
    Click $searchX $searchY
    Pause 500
    Type-Text "img_0001" 110
    Pause 1300
    Move-Smooth 560 380 300 0.03
    Pause 900
    $takes["search"] = Stop-Take
  }

  if (Want "dark") {
    Write-Host "[promo] take: dark"
    Reset-App
    $file = Join-Path $RawDir "dark.mkv"
    Start-Take $file
    $out = Run-Test "test/.promo/dark.test.tsx"
    if ($out -notmatch "\[promo\] dark") {
      Write-Host $out
      throw "the dark test did not finish"
    }
    Pause 900
    Move-Smooth 560 380 420 0.04
    Pause 200
    Wheel-Momentum -6 600
    Pause 900
    Move-Smooth 900 300 400 0.04
    Pause 800
    $takes["dark"] = Stop-Take
    $out = Run-Test "test/.promo/light.test.tsx"
    if ($out -notmatch "\[promo\] light") {
      Write-Host $out
      throw "the light test did not finish"
    }
  }

  foreach ($name in $takes.Keys) {
    Write-Host ("[promo] {0}: {1} s" -f $name, $takes[$name])
  }
  if ($DryRun) { Write-Host "[promo] dry run done" }
  else { Write-Host "[promo] raw takes in $RawDir" }
}
finally {
  Restore-All
}
