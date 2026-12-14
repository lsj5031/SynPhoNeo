# Records the README's demo clips from the built Windows app, in one take each.
#
#   powershell -ExecutionPolicy Bypass -File tools/demo/record-demo.ps1
#   powershell ... -File tools/demo/record-demo.ps1 -DryRun     # no ffmpeg, just the moves
#   powershell ... -File tools/demo/record-demo.ps1 -SkipAlbum  # the five states only
#
# What it does:
#   1. starts the built app (`nsh run --target windows --port 8794`),
#   2. runs `client-nsh/test/.demo/prep.test.tsx` against it: the timeline, nothing
#      narrowed, 1280 x 760 — and prints where the controls are, in window points,
#   3. moves the window to the desktop's top-left corner and finds its client area,
#   4. records that area at the app's own size (2560 x 1520 px here) with ffmpeg's
#      gdigrab, 24 fps, the pointer drawn,
#   5. drives it with the real pointer and keyboard: a fast scroll with momentum, the
#      year rail over the moving grid, a month jump, the lightbox with two steps, and a
#      folder search that narrows the grid,
#   6. then, in the same session, one short album clip: open an album, look at the grid,
#      open a photo, turn two pages, close,
#   7. encodes docs/demo/*.mp4 at the capture's own size and a WebP for the README.
#
# Safety, because this drives a machine a person is using:
#   - every click and key first checks that the front window is the app, by title, and
#     aborts the take otherwise;
#   - every click and move first checks the point is inside the app's client area;
#   - the pointer and the front window are put back where they were when the take ends;
#   - a failed take writes nothing: the raw capture is deleted and the old files stay.
#
# All input is real Windows input (SetCursorPos, mouse_event, keybd_event), so the
# pointer is visible and moves in curves, not by teleporting. The app itself is only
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
  [switch]$NoStart,
  [switch]$SkipAlbum,
  [switch]$AlbumOnly,
  [int]$WebpBudgetMB = 20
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
$rawAlbum = Join-Path $temp "take-album.mkv"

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

# Physical pixels everywhere: the window box, the pointer and gdigrab must agree on
# what a coordinate means, or the capture is of the wrong part of the screen.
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

$started = $false
if (-not $NoStart) {
  Write-Host "[demo] starting the built app"
  Start-Process -FilePath "nsh" -ArgumentList @("run", "--target", "windows", "--port", "$Port") -WorkingDirectory $client | Out-Null
  $started = $true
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
foreach ($need in @("path", "month", "tile", "grid", "axis", "path-search", "path-albums", "album-cover")) {
  if (-not $rects.ContainsKey($need)) {
    Write-Host $prep
    throw "the prep did not report the $need point"
  }
}

# Where the person left the pointer and the front window: both go back at the end.
$startCursor = New-Object POINT
[Native]::GetCursorPos([ref]$startCursor) | Out-Null
$startForeground = [Native]::GetForegroundWindow()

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
$origin = New-Object POINT

# The client box in screen pixels. It is read again before each take: a test that sets
# the viewport can resize the window, and the capture and every point follow it.
function Refresh-Client {
  [Native]::GetClientRect($hwnd, [ref]$script:clientRect) | Out-Null
  $script:origin.X = 0
  $script:origin.Y = 0
  [Native]::ClientToScreen($hwnd, [ref]$script:origin) | Out-Null
  $script:cw = $script:clientRect.Right - $script:clientRect.Left
  $script:ch = $script:clientRect.Bottom - $script:clientRect.Top
}
Refresh-Client
$cw = $script:cw
$ch = $script:ch
Write-Host "[demo] client ${cw}x${ch} px at $($origin.X),$($origin.Y), scale $scale"

function To-Screen([double]$x, [double]$y) {
  return @([int][Math]::Round($origin.X + $x * $scale), [int][Math]::Round($origin.Y + $y * $scale))
}

# The point the take is about to use, in screen pixels, refused if it is not on the app.
function Point-Inside([double]$x, [double]$y, [string]$what) {
  $p = To-Screen $x $y
  if ($p[0] -lt $origin.X + 2 -or $p[0] -gt $origin.X + $cw - 2 -or
      $p[1] -lt $origin.Y + 2 -or $p[1] -gt $origin.Y + $ch - 2) {
    throw "abort: the $what point ($x, $y) is outside the app window; nothing more was sent"
  }
  return $p
}

# The app is the front window, by title, right now. Nothing is sent otherwise.
function Assert-App([string]$step) {
  $fg = [Native]::GetForegroundWindow()
  $title = Title-Of $fg
  if ($fg -ne $hwnd -or $title -ne "SynPhoNeo") {
    throw "abort: before $step the front window is '$title', not the app; the take stopped"
  }
}

function Move-Smooth([double]$x, [double]$y, [int]$ms = 500, [double]$bend = 0.0) {
  $to = Point-Inside $x $y "pointer"
  $from = New-Object POINT
  [Native]::GetCursorPos([ref]$from) | Out-Null
  $dx = $to[0] - $from.X
  $dy = $to[1] - $from.Y
  # A hand does not cross the screen on a ruler: the path bends a little to one side.
  # The side alternates with the call, so two moves in a row do not look stencilled.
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
    # ease-in-out, so the pointer leaves and arrives slowly
    $e = if ($t -lt 0.5) { 2 * $t * $t } else { 1 - [Math]::Pow(-2 * $t + 2, 2) / 2 }
    # the arc: nothing at either end, the bend in the middle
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
  [Native]::mouse_event(0x0002, 0, 0, 0, 0)   # left down
  Pause 60
  [Native]::mouse_event(0x0004, 0, 0, 0, 0)   # left up
  Pause 120
}

# A wheel that starts fast and lets go: the same notches, further and further apart, the
# way a fling runs out. The grid animates the rest.
function Wheel-Momentum([int]$notches, [int]$ms) {
  Assert-App "the wheel ($notches notches)"
  Assert-Pointer-Inside "the wheel"
  $dir = if ($notches -lt 0) { -120 } else { 120 }
  $n = [Math]::Abs($notches)
  $sent = 0.0
  for ($i = 0; $i -lt $n; $i++) {
    [Native]::mouse_event(0x0800, 0, 0, $dir, 0)
    # the gap grows with the square of the step: dense at the fling, sparse at the end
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
    $vk = switch ($ch) {
      "-" { 0xBD }
      "." { 0xBE }
      "/" { 0xBF }
      default { [int][char]([string]$ch).ToUpper() }
    }
    Key $vk $ms
  }
}

# The wheel goes to whatever is under the pointer, so the pointer has to be on the app.
function Assert-Pointer-Inside([string]$what) {
  $p = New-Object POINT
  [Native]::GetCursorPos([ref]$p) | Out-Null
  if ($p.X -lt $origin.X -or $p.X -gt $origin.X + $cw -or $p.Y -lt $origin.Y -or $p.Y -gt $origin.Y + $ch) {
    throw "abort: the pointer is outside the app window before $what; nothing more was sent"
  }
}

$script:bendSide = 1.0
$script:capture = $null
$script:clock = $null
$script:recorder = $null

function Start-Take([string]$file) {
  $script:capture = @(
    "-y", "-f", "gdigrab", "-framerate", "24",
    "-offset_x", "$($origin.X)", "-offset_y", "$($origin.Y)",
    "-video_size", "${cw}x${ch}", "-draw_mouse", "1",
    # The clock of the screen, not of the frames: a big window can drop a frame or two
    # without the clip going faster than the person's hand did.
    "-use_wallclock_as_timestamps", "1",
    "-i", "desktop",
    "-t", "40",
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
  # The take ends where the storyboard does; the encode cuts a little earlier, so the
  # file never ends mid-move or on the frame the app went away.
  $seconds = [Math]::Max(4, [Math]::Round($script:clock.Elapsed.TotalSeconds - 0.5, 2))
  $script:clock.Stop()
  $script:clock = $null
  # gdigrab starts a little after the clock and runs a little slow, so the capture is
  # held past the storyboard: the file must cover every step, and the encode cuts the
  # hold off again.
  Start-Sleep -Milliseconds 3200
  # The capture is stopped now, not at its own limit: the file gets its ending, and the
  # next take is not recorded while this one is still reading the screen.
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

# The app is topmost, but Windows gives the keyboard only to the window that took a
# real click. One click on the toolbar's empty middle presses nothing and makes the app
# the one every key of the take belongs to; without it, nothing is recorded.
if ([Native]::GetForegroundWindow() -ne $hwnd) {
  Write-Host "[demo] giving the app the keyboard"
  Click 640 46
  Pause 400
}
Assert-App "the take"

# The pointer waits off the window, so the take opens with it coming in.
[Native]::SetCursorPos($cw - 60, $ch + 32) | Out-Null

$take = 0
$albumTake = 0
function Centre-Of($table, [string]$name) {
  $r = $table[$name]
  return @(($r.X + $r.W / 2), ($r.Y + $r.H / 2))
}
$pathPoint = Centre-Of $rects "path"

# The album clip starts on the album list, but its first photo is a tile of the album's
# own grid, which sits where the first tile of the timeline sits.
$tilePoint = Centre-Of $rects "tile"

try {
  if ($AlbumOnly) { throw "[demo] album only: take 1 is skipped" }
  Write-Host "[demo] take 1: the five states"
  Start-Take $raw

  # 1. the timeline: a fling down a year, started in the grid and let go
  Move-Smooth 560 380 360 0.04
  Pause 120
  Wheel-Momentum -16 1100
  Pause 320

  # 2. the year rail: open over the moving grid, still while the years are read
  Move-Smooth 980 300 380 0.05
  Pause 200
  Wheel-Momentum -5 380
  Pause 820            # the years are readable here
  # 3. the month: off the grid, so the rail folds; M puts the caret in the box
  Move-Smooth 610 26 420 0.02
  Pause 120
  Key 0x4D 0
  Pause 220
  Type-Text "2024-03" 85
  Pause 380
  Key 0x0D 0
  Pause 1300

  # 4. one photo, then two steps forward
  Move-Smooth 112 207 420 0.03
  Click 112 207
  Pause 650
  Key 0x27 0        # right
  Pause 420
  Key 0x27 0        # right
  Pause 480
  Key 0x1B 0        # escape
  Pause 340

  # 5. the path's own search, narrowing the grid to one folder
  Key-With 0x11 0x4C      # Ctrl+L: the list opens with its search box focused
  Pause 340
  Move-Smooth 640 660 300 0.02
  Type-Text "2024" 95
  Pause 520
  Key 0x0D 0              # enter: the first row, the 2024 folder
  Pause 1600            # the folder's first page
  # The list stays where it was over the grid after a folder is picked (Esc does not
  # put it away while its search box has the keyboard), so the path button is pressed
  # again, the way a person does, and the narrowed grid is what the clip ends on.
  Move-Smooth $pathPoint[0] $pathPoint[1] 380 0.02
  Click $pathPoint[0] $pathPoint[1]
  Pause 620
  Move-Smooth 300 430 320 0.02
  Pause 560

  $take = Stop-Take
} catch {
  if ($script:clock) { $script:clock.Stop(); $script:clock = $null }
  if ($script:recorder -and -not $script:recorder.HasExited) { $script:recorder.Kill(); $script:recorder = $null }
  Start-Sleep -Milliseconds 1200
  if (Test-Path $raw) { Remove-Item -Force $raw }
  if (-not $AlbumOnly) {
    [Native]::SetWindowPos($hwnd, [IntPtr](-2), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010) | Out-Null
    [Native]::SetCursorPos($startCursor.X, $startCursor.Y) | Out-Null
    [Native]::SetForegroundWindow($startForeground) | Out-Null
    throw "$($_.Exception.Message)  (the take was thrown away; nothing was encoded)"
  }
  Write-Host "$($_.Exception.Message)"
}

if ($DryRun) {
  Write-Host "[demo] dry run done"
  exit 0
}

if ($AlbumOnly) {
  $take = 0
  Write-Host "[demo] album only: take 1 is skipped"
} else {
Write-Host "[demo] encoding the five states: $take s"
}
$webp = Join-Path $out "synphoneo-demo.webp"
$mp4 = Join-Path $out "synphoneo-demo.mp4"
$poster = Join-Path $out "synphoneo-demo-poster.png"
if ($take -gt 0) {

# The download is the capture itself: the app's own 2560 x 1520 at 24 fps.
& ffmpeg -y -t $take -i $raw -vf "fps=24" -c:v libx264 -profile:v high -crf 20 -preset slow -pix_fmt yuv420p -movflags +faststart -an $mp4

# The README's inline picture is a WebP, which has no inter-frame prediction: every
# frame stands alone, so the budget buys frames or pixels, not both. Quality steps down
# until the file fits the budget; the best one that fits is the one kept.
$budget = $WebpBudgetMB * 1MB
$best = $null
foreach ($q in @(30, 28, 26, 24, 22, 20, 18, 16, 14)) {
  $trial = Join-Path $temp "webp-$q.webp"
  & ffmpeg -y -t $take -i $raw -vf "fps=24,scale=1200:-2:flags=lanczos" -c:v libwebp -lossless 0 -q:v $q -loop 0 -an $trial
  $size = (Get-Item $trial).Length
  Write-Host "[demo] webp q$q $([int]($size / 1KB)) KB"
  if ($size -le $budget) { $best = $trial; break }
  Remove-Item -Force $trial
}
if (-not $best) { throw "no WebP fits $WebpBudgetMB MB; the MP4 is the only file" }
Copy-Item -Force $best $webp

& ffmpeg -y -t $take -ss 1.0 -i $raw -frames:v 1 -vf "scale=1200:-2:flags=lanczos" $poster
}

if (-not $SkipAlbum) {
  # The album clip, in the same session and the same window, but from its own marked
  # state: the album list, the covers drawn, the point of the cover it opens. The first
  # take ends in a folder with a popover open, where the list's rows sit elsewhere.
  Write-Host "[demo] take 2: one album"
  $album = 0
  Push-Location $client
  try { $prep2 = & nsh test "test/.demo/album.test.tsx" "--attach=$Port" 2>&1 | Out-String }
  finally { Pop-Location }
  if ($prep2 -notmatch "\[demo\] ready") {
    throw "the album prep did not finish; the second clip was not recorded"
  }
  $albumRects = @{}
  foreach ($line in ($prep2 -split "`n")) {
    if ($line -match "\[demo\] rect ([\w-]+) (\d+) (\d+) (\d+) (\d+)") {
      $albumRects[$Matches[1]] = @{ X = [int]$Matches[2]; Y = [int]$Matches[3]; W = [int]$Matches[4]; H = [int]$Matches[5] }
    }
  }
  if (-not $albumRects.ContainsKey("album-cover")) { throw "the album prep did not report the cover" }
  # The prep sets the viewport, so the window may have moved or changed size: every
  # point of the second clip is worked out against the box it has now.
  Refresh-Client
  Write-Host "[demo] client ${cw}x${ch} px at $($origin.X),$($origin.Y) for the second clip"
  Assert-App "the second clip"
  $coverPoint = Centre-Of $albumRects "album-cover"
  try {
    Start-Take $rawAlbum
    Move-Smooth 620 300 480 0.05
    Pause 650             # a look at the covers, the rail over them
    Move-Smooth $coverPoint[0] $coverPoint[1] 520 0.04
    Pause 250
    Click $coverPoint[0] $coverPoint[1]
    Pause 2600            # the album's own grid
    Move-Smooth $tilePoint[0] $tilePoint[1] 400 0.03
    Pause 380
    Click $tilePoint[0] $tilePoint[1]
    Pause 800
    Key 0x27 0
    Pause 460
    Key 0x27 0
    Pause 520
    Key 0x1B 0
    Pause 420
    $album = Stop-Take
  } catch {
    if ($script:clock) { $script:clock.Stop(); $script:clock = $null }
    if ($script:recorder -and -not $script:recorder.HasExited) { $script:recorder.Kill(); $script:recorder = $null }
    Start-Sleep -Milliseconds 1200
    if (Test-Path $rawAlbum) { Remove-Item -Force $rawAlbum }
    # An older album clip would be a clip of an older app: it goes, so the README cannot
    # show one that no take produced today.
    foreach ($stale in @("synphoneo-album.webp", "synphoneo-album.mp4")) {
      $p = Join-Path $out $stale
      if (Test-Path $p) { Remove-Item -Force $p }
    }
    Write-Host "[demo] the album clip failed and is not written: $($_.Exception.Message)"
    $albumTake = 0
  }
  if ($album -gt 0) {
    $albumTake = $album
    Write-Host "[demo] encoding the album clip: $album s"
    $albumWebp = Join-Path $out "synphoneo-album.webp"
    $albumMp4 = Join-Path $out "synphoneo-album.mp4"
    & ffmpeg -y -t $albumTake -i $rawAlbum -vf "fps=24" -c:v libx264 -profile:v high -crf 20 -preset slow -pix_fmt yuv420p -movflags +faststart -an $albumMp4
    & ffmpeg -y -t $albumTake -i $rawAlbum -vf "fps=24,scale=1200:-2:flags=lanczos" -c:v libwebp -lossless 0 -q:v 24 -loop 0 -an $albumWebp
  }
}

# The app goes back behind other windows, the pointer and the front window go back where
# they were found.
[Native]::SetWindowPos($hwnd, [IntPtr](-2), 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor 0x0010) | Out-Null
[Native]::SetCursorPos($startCursor.X, $startCursor.Y) | Out-Null
[Native]::SetForegroundWindow($startForeground) | Out-Null
if ($started) {
  $app.Refresh()
  if (-not $app.HasExited) { $app.CloseMainWindow() | Out-Null; Pause 800; if (-not $app.HasExited) { $app.Kill() } }
}

foreach ($file in @($webp, $mp4, $poster, (Join-Path $out "synphoneo-album.webp"), (Join-Path $out "synphoneo-album.mp4"))) {
  if (Test-Path $file) {
    Write-Host "[demo] $(Split-Path $file -Leaf) $([int]((Get-Item $file).Length / 1KB)) KB"
  }
}
