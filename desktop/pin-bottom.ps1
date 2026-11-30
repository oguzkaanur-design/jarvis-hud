# Mürekkep — desktop-layer helper.
#
# Windows draws every normal window above the wallpaper. This helper keeps
# pushing the Electron board to the bottom of the z-order (HWND_BOTTOM), so it
# sits on the wallpaper and other windows cover it. While the board owns the
# foreground window it is left alone, otherwise clicking a card would fight
# the z-order change.
param(
  [Parameter(Mandatory = $true)][long]$Hwnd,
  [int]$IntervalMs = 500
)

Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class MurekkepDesktopLayer
{
    [DllImport("user32.dll", SetLastError = true)]
    public static extern bool SetWindowPos(IntPtr hWnd, IntPtr insertAfter, int x, int y, int cx, int cy, uint flags);

    [DllImport("user32.dll")]
    public static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    public static extern bool IsWindow(IntPtr hWnd);
}
'@

if ($IntervalMs -lt 200) { $IntervalMs = 500 }

$target = [IntPtr]$Hwnd
$bottom = [IntPtr]1
# SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE | SWP_NOOWNERZORDER
$flags = 0x0001 -bor 0x0002 -bor 0x0010 -bor 0x0200

while ($true) {
  if (-not [MurekkepDesktopLayer]::IsWindow($target)) { break }
  if ([MurekkepDesktopLayer]::GetForegroundWindow() -ne $target) {
    [void][MurekkepDesktopLayer]::SetWindowPos($target, $bottom, 0, 0, 0, 0, $flags)
  }
  Start-Sleep -Milliseconds $IntervalMs
}
