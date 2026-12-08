# SPDX-FileCopyrightText: 2026 ADADP AI LTD
# SPDX-License-Identifier: MIT
<#
.SYNOPSIS
  Starts a program the way Explorer would (a GUI start, no console) and watches the desktop for console windows
  (conhost's ConsoleWindowClass, Windows Terminal's CASCADIA_HOSTING_WINDOW_CLASS) that appear while it runs.
  Each one is logged with its process and the process tree, and a screenshot is saved. Exits 1 when any appeared.
  Used by Test-Installer.ps1: the desktop app must start without a cmd window flashing.
#>
[CmdletBinding()]
param(
  [Parameter(Mandatory = $true)] [string] $File,
  [string[]] $Arguments = @(),
  [int] $Seconds = 40,
  [hashtable] $Environment = @{},
  [string] $OutDir = ""
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest
if (-not $OutDir) { $OutDir = Join-Path ($(if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP })) "console-watch" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
public static class FhWin {
  public delegate bool EnumProc(IntPtr h, IntPtr p);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  static readonly object Gate = new object();
  static readonly HashSet<long> Known = new HashSet<long>();
  static readonly List<string> Found = new List<string>();
  static volatile bool Running;
  // what is visible now: "handle|class|pid|title"
  public static List<string> Visible() {
    var found = new List<string>();
    EnumWindows((h, p) => {
      if (!IsWindowVisible(h)) return true;
      var c = new StringBuilder(256); GetClassName(h, c, 256);
      var t = new StringBuilder(512); GetWindowText(h, t, 512);
      uint pid; GetWindowThreadProcessId(h, out pid);
      found.Add(h.ToInt64() + "|" + c.ToString() + "|" + pid + "|" + t.ToString());
      return true;
    }, IntPtr.Zero);
    return found;
  }
  static string Image(uint pid) {
    try { using (var p = Process.GetProcessById((int)pid)) return p.ProcessName; } catch { return "(gone)"; }
  }
  // Polls every 5 ms on a thread of its own, so a window that flashes for a moment is still seen.
  public static void Start() {
    foreach (var w in Visible()) Known.Add(long.Parse(w.Split('|')[0]));
    Running = true;
    var t = new Thread(() => {
      while (Running) {
        foreach (var w in Visible()) {
          var parts = w.Split(new[] { '|' }, 4);
          long h = long.Parse(parts[0]);
          lock (Gate) {
            if (Known.Contains(h)) continue;
            Known.Add(h);
            Found.Add(DateTime.Now.ToString("HH:mm:ss.fff") + "|" + parts[1] + "|" + parts[2] + "|" + Image(uint.Parse(parts[2])) + "|" + parts[3]);
          }
        }
        Thread.Sleep(5);
      }
    });
    t.IsBackground = true;
    t.Start();
  }
  public static List<string> Take() { lock (Gate) { var copy = new List<string>(Found); Found.Clear(); return copy; } }
  public static void Stop() { Running = false; }
}
"@

$consoleClasses = @("ConsoleWindowClass", "CASCADIA_HOSTING_WINDOW_CLASS")
$procsBefore = @{}
foreach ($p in Get-CimInstance Win32_Process) { $procsBefore[[int]$p.ProcessId] = $true }
[FhWin]::Start()

foreach ($k in $Environment.Keys) { Set-Item -Path "Env:$k" -Value $Environment[$k] }
# ShellExecute, as a Start menu shortcut does
$app = if ($Arguments.Count) { Start-Process -FilePath $File -ArgumentList $Arguments -PassThru } else { Start-Process -FilePath $File -PassThru }
Write-Host "Started $File (pid $($app.Id)); watching for console windows for $Seconds s"

function Shot([string] $name) {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
    $bmp = New-Object System.Drawing.Bitmap $bounds.Width, $bounds.Height
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
    $bmp.Save((Join-Path $OutDir $name)); $g.Dispose(); $bmp.Dispose()
  } catch { Write-Host "No screenshot: $($_.Exception.Message)" }
}

$flashes = New-Object System.Collections.Generic.List[string]
$newProcs = @{}
$end = (Get-Date).AddSeconds($Seconds)
$shot = 0
while ((Get-Date) -lt $end) {
  foreach ($w in [FhWin]::Take()) {
    $parts = $w.Split("|", 5)
    $line = "{0} window class={1} pid={2} ({3}) title='{4}'" -f $parts[0], $parts[1], $parts[2], $parts[3], $parts[4]
    Write-Host $line
    if ($consoleClasses -contains $parts[1]) {
      $flashes.Add($line)
      if ($shot -lt 3) { Shot "console-window-$shot.png"; $shot++ }
    }
  }
  foreach ($p in Get-CimInstance Win32_Process) {
    $id = [int]$p.ProcessId
    if (-not $procsBefore.ContainsKey($id) -and -not $newProcs.ContainsKey($id)) {
      $newProcs[$id] = "{0:HH:mm:ss.fff} pid={1} parent={2} {3} :: {4}" -f (Get-Date), $id, $p.ParentProcessId, $p.Name, $p.CommandLine
    }
  }
  Start-Sleep -Milliseconds 200
}
[FhWin]::Stop()
foreach ($w in [FhWin]::Take()) {
  $parts = $w.Split("|", 5)
  $line = "{0} window class={1} pid={2} ({3}) title='{4}'" -f $parts[0], $parts[1], $parts[2], $parts[3], $parts[4]
  Write-Host $line
  if ($consoleClasses -contains $parts[1]) { $flashes.Add($line) }
}

Write-Host "`nProcesses started meanwhile:"
$newProcs.Values | Sort-Object | ForEach-Object { Write-Host "  $_" }
Shot "desktop-after.png"
try { if (-not $app.HasExited) { $app.Kill($true) } } catch { }
if ($flashes.Count) {
  Write-Host "`nConsole windows that appeared:"
  $flashes | ForEach-Object { Write-Host "  $_" }
  exit 1
}
Write-Host "`nNo console window appeared."
exit 0
