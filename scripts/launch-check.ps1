# Release gate: installs the freshly built Drift into a throwaway profile, starts it, and checks
# that it opens its window and keeps running without crashing, hanging or showing an error box.
# Saves a screenshot (launch-check.png) either way. Exits non-zero on any failure, which stops
# the release workflow before anything is published.
param([string]$Installer, [string]$Out = 'launch-check')
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $Out | Out-Null

Add-Type -AssemblyName System.Drawing, System.Windows.Forms
Add-Type @'
using System; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public static class Win {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc f, IntPtr p);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public class W { public IntPtr H; public uint Pid; public string Cls, Title; public int Wd, Ht; }
  public static List<W> Visible(HashSet<uint> pids) {
    var list = new List<W>();
    EnumWindows((h, p) => {
      uint pid; GetWindowThreadProcessId(h, out pid);
      if (!pids.Contains(pid) || !IsWindowVisible(h)) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      RECT r; GetWindowRect(h, out r);
      list.Add(new W { H = h, Pid = pid, Cls = c.ToString(), Title = t.ToString(), Wd = r.R - r.L, Ht = r.B - r.T });
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@

function Shot($name) {
  try {
    $b = [System.Windows.Forms.SystemInformation]::VirtualScreen
    $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($b.Left, $b.Top, 0, 0, $bmp.Size)
    $bmp.Save((Join-Path $Out $name), [System.Drawing.Imaging.ImageFormat]::Png)
    $g.Dispose(); $bmp.Dispose()
  } catch { Write-Host "Screenshot failed: $_" }
}
function DriftPids { @(Get-Process -Name Drift -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id }) }
function Wins { $h = New-Object 'System.Collections.Generic.HashSet[uint32]'; foreach ($i in (DriftPids)) { [void]$h.Add($i) }; ,[Win]::Visible($h) }
function KillDrift { Get-Process -Name Drift -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue; Start-Sleep 2 }

# Throwaway profile: Drift keeps its settings under %APPDATA%\Drift and the installer puts
# the app under %LOCALAPPDATA%\Programs, so pointing both at a temp folder means no earlier
# state (and Startup boost / Stay ready after closing stay at their default, off).
$root = Join-Path $env:RUNNER_TEMP 'drift-launch-check'
Remove-Item -Recurse -Force $root -ErrorAction SilentlyContinue
$env:APPDATA = Join-Path $root 'Roaming'; $env:LOCALAPPDATA = Join-Path $root 'Local'
New-Item -ItemType Directory -Force -Path $env:APPDATA, $env:LOCALAPPDATA | Out-Null
KillDrift

$fail = $null
try {
  Write-Host "Installing $Installer silently..."
  $p = Start-Process -FilePath $Installer -ArgumentList '/S' -PassThru -Wait
  if ($p.ExitCode -ne 0) { throw "installer exited with code $($p.ExitCode)" }
  $exe = Join-Path $env:LOCALAPPDATA 'Programs\Drift\Drift.exe'
  if (-not (Test-Path $exe)) { $exe = (Get-ChildItem $env:LOCALAPPDATA -Recurse -Filter Drift.exe -ErrorAction SilentlyContinue | Select-Object -First 1).FullName }
  if (-not $exe) { throw 'installer finished but Drift.exe was not found' }
  KillDrift   # in case the installer started it

  Write-Host "Starting $exe"
  $main = Start-Process -FilePath $exe -PassThru
  $win = $null; $deadline = (Get-Date).AddSeconds(60)
  while (-not $win -and (Get-Date) -lt $deadline) {
    Start-Sleep -Milliseconds 500
    $ws = Wins
    $box = $ws | Where-Object { $_.Cls -eq '#32770' } | Select-Object -First 1
    if ($box) { throw "Drift showed an error box: '$($box.Title)'" }
    $win = $ws | Where-Object { $_.Cls -like 'Chrome_WidgetWin*' -and $_.Wd -ge 400 -and $_.Ht -ge 300 } | Select-Object -First 1
    if (-not $win -and -not (DriftPids)) { throw 'Drift exited before showing a window' }
  }
  if (-not $win) { throw 'no Drift window appeared within 60 seconds' }
  Write-Host ("Window up: '{0}' {1}x{2}" -f $win.Title, $win.Wd, $win.Ht)
  [Win]::SetForegroundWindow($win.H) | Out-Null

  # Let it settle, then make sure it is still alive, still answering, and showed no error box.
  Start-Sleep -Seconds 10
  $ws = Wins
  $box = $ws | Where-Object { $_.Cls -eq '#32770' } | Select-Object -First 1
  if ($box) { throw "Drift showed an error box: '$($box.Title)'" }
  $proc = Get-Process -Id $win.Pid -ErrorAction SilentlyContinue
  if (-not $proc) { throw 'Drift closed (crashed) after showing its window' }
  if (-not $proc.Responding) { Start-Sleep 5; $proc.Refresh(); if (-not $proc.Responding) { throw 'Drift window is not responding (hung)' } }
  if (-not ($ws | Where-Object { $_.Cls -like 'Chrome_WidgetWin*' -and $_.Wd -ge 400 })) { throw 'Drift window disappeared' }
  Write-Host "Drift is running: $((DriftPids).Count) processes, window responding."
} catch { $fail = "$_" }

Shot 'launch-check.png'
$log = Join-Path $env:APPDATA 'Drift\logs\launch.log'
if (Test-Path $log) { Write-Host '--- launch.log ---'; Get-Content $log -Tail 40; Copy-Item $log $Out }
KillDrift
if (DriftPids) { Write-Host 'Warning: a Drift process was still running after the check.' }
if ($fail) { Write-Host "::error::Launch check failed: $fail"; exit 1 }
Write-Host 'Launch check passed.'
