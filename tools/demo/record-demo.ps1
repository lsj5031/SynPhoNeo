# Records the README's demo clip from the built Windows app, in one take.
#
#   powershell -ExecutionPolicy Bypass -File tools/demo/record-demo.ps1
#   powershell ... -File tools/demo/record-demo.ps1 -DryRun     # no ffmpeg, just the moves
#
# What it does:
#   1. starts the built app (`nsh run --target windows --port 8794`),
#   2. runs `client-nsh/test/.demo/prep.test.tsx` against it: the timeline, nothing
#      narrowed, 1280 x 760 — and prints where the controls are, in window points,
#   3. moves the window to the desktop's top-left corner and finds its client area,
#   4. records that area with ffmpeg's gdigrab (the pointer is drawn),
#   5. drives it with the real pointer and keyboard: a fast scroll, a month jump, the
#      year rail opening and folding, the lightbox with two steps, and a folder search
#      that narrows the grid,
#   6. encodes docs/demo/*.webp, *.mp4 and a poster from the take.
#
# All input is real Windows input (SetCursorPos, mouse_event, keybd_event), so the
# pointer is visible and moves in steps, not by teleporting. The app itself is only
# touched through the prep test, which also makes the points it reports the points the
# take uses.
#
# The NAS must already be signed in in the app's data directory (the same window
# `scripts/visual.sh` drives), and the test library is the one the README's pictures
# show.

param(
  [int]$Port = 8794,
  [string]$OutDir = "docs/demo",
  [switch]$DryRun,
  [switch]$NoStart
)

# Tools print progress on stderr; this is not a failure unless the step says so.
$ErrorActionPreference = "Continue"
$root = Resolve-Path (Join-Path $PSScriptRoot "../..")
$client = Join-Path $root "client-nsh"
$out = Join-Path $root $OutDir
New-Item -ItemType Directory -Force -Path $out | Out-Null
$temp = Join-Path ([System.IO.Path]::GetTempPath()) "synphoneo-demo"
New-Item -ItemType Directory -Force -Path $temp | Out-Null
$raw = Join-Path $temp "take.mkv"

Add-Type @"
using System;
using System.Runtime.InteropServices;
public struct RECT { public int Left, Top, Right, Bottom; }
public struct POINT { public int X, Y; }
public static class Native {
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, int data, int extra);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, int extra);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr SetActiveWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hwnd, int cmd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr hwnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr hwnd, ref POINT p);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
}
"@

# Physical pixels everywhere: the window box, the pointer and gdigrab must agree on
# what a coordinate means, or the capture is of the wrong part of the screen.
[Native]::SetProcessDpiAwarenessContext([IntPtr](-4)) | Out-Null

function Pause([int]$ms) { Start-Sleep -Milliseconds $ms }

function Find-App {
  for ($i = 0; $i -lt 60; $i++) {
    $proc = Get-Process | Where-Object { $_.MainWindowTitle -eq "SynPhoNeo" } | Select-Object -First 1
    if ($proc) { return $proc }
    Start-Sleep -Milliseconds 500
  }
  throw "the app window did not appear"
}

if (-not $NoStart) {
  Write-Host "[demo] starting the built app"
  Start-Process -FilePath "nsh" -ArgumentList @("run", "--target", "windows", "--port", "$Port") -WorkingDirectory $client | Out-Null
}
$app = Find-App
Pause 4000

Write-Host "[demo] prep: timeline, nothing narrowed, 1280 x 760"
Push-Location $client
try { $prep = & nsh test "test/.demo/prep.test.tsx" "--attach=$Port" 2>&1 | Out-String }
finally { Pop-Location }
if ($prep -notmatch "\[demo\] ready") {
  Write-Host $prep
  throw "the prep test did not finish"
}

# The points the prep reports, in window points.
$rects = @{}
foreach ($line in ($prep -split "`n")) {
  if ($line -match "\[demo\] rect ([\w-]+) (\d+) (\d+) (\d+) (\d+)") {
    $rects[$Matches[1]] = @{ X = [int]$Matches[2]; Y = [int]$Matches[3]; W = [int]$Matches[4]; H = [int]$Matches[5] }
  }
}
foreach ($need in @("path", "month", "tile", "grid", "axis", "path-search")) {
  if (-not $rects.ContainsKey($need)) {
    Write-Host $prep
    throw "the prep did not report the $need point"
  }
}

# The window at the desktop's corner, so the capture region is stable and whole.
$app.Refresh()
$hwnd = $app.MainWindowHandle
[Native]::ShowWindow($hwnd, 9) | Out-Null      # restore if maximised
# In front of whatever else is open, at the desktop's corner: gdigrab reads the
# screen, so the app has to be what the screen shows there. A topmost window comes
# up without the foreground rights Windows reserves for the process that is already
# in front; the first real click in it gives it the keyboard.
[Native]::SetWindowPos($hwnd, [IntPtr](-1), 0, 0, 0, 0, 0x0001) | Out-Null
Pause 600

$dpi = [Native]::GetDpiForWindow($hwnd)
$scale = $dpi / 96.0
$clientRect = New-Object RECT
[Native]::GetClientRect($hwnd, [ref]$clientRect) | Out-Null
$origin = New-Object POINT
$origin.X = 0
$origin.Y = 0
[Native]::ClientToScreen($hwnd, [ref]$origin) | Out-Null
$cw = $clientRect.Right - $clientRect.Left
$ch = $clientRect.Bottom - $clientRect.Top
Write-Host "[demo] client ${cw}x${ch} px at $($origin.X),$($origin.Y), scale $scale"

function To-Screen([double]$x, [double]$y) {
  return @([int]($origin.X + $x * $scale), [int]($origin.Y + $y * $scale))
}

function Move-Smooth([double]$x, [double]$y, [int]$ms = 500) {
  $to = To-Screen $x $y
  $from = New-Object POINT
  [Native]::GetCursorPos([ref]$from) | Out-Null
  $steps = [Math]::Max(6, [int]($ms / 16))
  for ($i = 1; $i -le $steps; $i++) {
    $t = $i / $steps
    # ease-in-out, so the pointer leaves and arrives slowly
    $e = if ($t -lt 0.5) { 2 * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 2) / 2 }
    $px = [int]($from.X + ($to[0] - $from.X) * $e)
    $py = [int]($from.Y + ($to[1] - $from.Y) * $e)
    [Native]::SetCursorPos($px, $py) | Out-Null
    Start-Sleep -Milliseconds 16
  }
  [Native]::SetCursorPos($to[0], $to[1]) | Out-Null
}

function Click([double]$x, [double]$y) {
  $to = To-Screen $x $y
  [Native]::SetCursorPos($to[0], $to[1]) | Out-Null
  Pause 40
  [Native]::mouse_event(0x0002, 0, 0, 0, 0)   # left down
  Pause 60
  [Native]::mouse_event(0x0004, 0, 0, 0, 0)   # left up
  Pause 120
}

function Wheel([int]$notches, [int]$ms) {
  $step = [Math]::Max(20, [int]($ms / [Math]::Max(1, [Math]::Abs($notches))))
  $dir = if ($notches -lt 0) { -120 } else { 120 }
  for ($i = 0; $i -lt [Math]::Abs($notches); $i++) {
    [Native]::mouse_event(0x0800, 0, 0, $dir, 0)
    Start-Sleep -Milliseconds $step
  }
}

function Key([int]$vk, [int]$ms = 60) {
  [Native]::keybd_event([byte]$vk, 0, 0, 0)
  Start-Sleep -Milliseconds 40
  [Native]::keybd_event([byte]$vk, 0, 2, 0)
  Start-Sleep -Milliseconds $ms
}

function Key-With([int]$mod, [int]$vk) {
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
    $vk = switch ($ch) {
      "-" { 0xBD }
      "." { 0xBE }
      "/" { 0xBF }
      default { [int][char]([string]$ch).ToUpper() }
    }
    Key $vk $ms
  }
}

# --- the take -------------------------------------------------------------------

# The window is topmost, but Windows gives the keyboard only to the window that took a
# real click. One click on the toolbar's empty middle presses nothing and makes the app
# the one every key of the take belongs to; without it, nothing is recorded.
if ([Native]::GetForegroundWindow() -ne $hwnd) {
  Write-Host "[demo] giving the app the keyboard"
  Click 640 46
  Pause 400
}
if ([Native]::GetForegroundWindow() -ne $hwnd) {
  throw "the app did not take the keyboard focus; nothing was recorded"
}

# The pointer waits off the window, so the take starts with it entering.
[Native]::SetCursorPos($cw - 60, $ch + 32) | Out-Null

$clock = $null
if (-not $DryRun) {
  $ffmpegArgs = @(
    "-y", "-f", "gdigrab", "-framerate", "30",
    "-offset_x", "$($origin.X)", "-offset_y", "$($origin.Y)",
    "-video_size", "${cw}x${ch}", "-draw_mouse", "1",
    "-i", "desktop",
    "-t", "30",
    "-c:v", "libx264", "-preset", "ultrafast", "-crf", "16", "-pix_fmt", "yuv420p",
    $raw
  )
  Start-Process -FilePath "ffmpeg" -ArgumentList $ffmpegArgs -WindowStyle Hidden | Out-Null
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  Pause 900
}

$take = 0
try {
  # 1. the timeline, scrolling fast through a year
  Move-Smooth 620 420 400
  Pause 150
  Wheel -18 1200
  Pause 450

  # 2. the year rail: one more move of the grid opens it, and it folds away again
  Move-Smooth 1000 420 450
  Pause 150
  Wheel -6 450
  Pause 900             # the years are readable
  Pause 900             # and it folds back to its line

  # 3. a month typed, landed on, and the box emptied: M puts the caret in the box, so a
  # later window-width change cannot move the click away from it. No scroll after this:
  # the landing must stay where it is for the photo below to be the month's own.
  Move-Smooth 610 26 400
  Pause 150
  Key 0x4D 0
  Pause 250
  Type-Text "2024-03" 90
  Pause 400
  Key 0x0D 0
  Pause 1600

  # 4. one photo, then two steps forward
  Move-Smooth 112 207 500
  Click 112 207
  Pause 800
  Key 0x27 0        # right
  Pause 500
  Key 0x27 0        # right
  Pause 550
  Key 0x1B 0        # escape
  Pause 400

  # 5. the path's own search, narrowing the grid to one folder
  Key-With 0x11 0x4C      # Ctrl+L: the list opens with its search box focused
  Pause 450
  Move-Smooth 640 700 350
  Type-Text "2024" 100
  Pause 650
  Key 0x0D 0              # enter: the first row, the 2024 folder
  Pause 1400
  Move-Smooth 300 430 350
  Pause 300
}
finally {
  # The take ends where the storyboard does; the recorder holds a little longer than
  # that and the encode cuts at the mark, so the file never ends mid-move.
  if ($clock) {
    $take = [Math]::Max(4, [Math]::Round($clock.Elapsed.TotalSeconds - 0.5, 2))
    $clock.Stop()
    Start-Sleep -Milliseconds 1200
  }
}

if ($DryRun) {
  Write-Host "[demo] dry run done"
  exit 0
}

Write-Host "[demo] encoding"
$webp = Join-Path $out "synphoneo-demo.webp"
$mp4 = Join-Path $out "synphoneo-demo.mp4"
$poster = Join-Path $out "synphoneo-demo-poster.png"

& ffmpeg -y -t $take -i $raw -vf "fps=12,scale=1200:-2:flags=lanczos" -c:v libwebp -lossless 0 -q:v 20 -loop 0 -an $webp
& ffmpeg -y -t $take -i $raw -vf "scale=1200:-2:flags=lanczos" -c:v libx264 -profile:v high -crf 24 -preset slow -pix_fmt yuv420p -movflags +faststart -an $mp4
& ffmpeg -y -t $take -ss 1.2 -i $raw -frames:v 1 -vf "scale=1200:-2:flags=lanczos" $poster

# The app goes back behind other windows.
[Native]::SetWindowPos($hwnd, [IntPtr](-2), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010) | Out-Null

foreach ($file in @($webp, $mp4, $poster)) {
  if (-not (Test-Path $file)) { throw "the encode did not write $file" }
  Write-Host "[demo] $(Split-Path $file -Leaf) $([int]((Get-Item $file).Length / 1KB)) KB"
}
