# Pictures of every page of the installer, taken on GitHub's Windows machine, so somebody can look at them. Not for a PC in use.
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
New-Item -ItemType Directory -Force pictures | Out-Null
function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $pic = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  [System.Drawing.Graphics]::FromImage($pic).CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $pic.Save("$PWD\pictures\$name.png")
}
$shell = New-Object -ComObject WScript.Shell
Start-Process release\SolaceSleepSetup.exe
Start-Sleep 12
foreach ($page in '1-welcome', '2-this-pc', '3-choices') {
  [void]$shell.AppActivate('Setup - Solace Sleep')
  Start-Sleep $(if ($page -eq "2-this-pc") { 20 } else { 5 })
  Shot $page
  $shell.SendKeys('%n')
  $shell.SendKeys('%i')
  Start-Sleep 2
}
Start-Sleep 3
Shot '4-installing'
Start-Sleep 60
Shot '5-ready'
Stop-Process -Name SolaceSleepSetup* , SolaceHub, SolaceSleep -Force -ErrorAction SilentlyContinue
Get-Process | Where-Object { $_.MainWindowTitle -like '*Solace*' } | Stop-Process -Force -ErrorAction SilentlyContinue
Start-Sleep 3
Remove-Item "$env:LOCALAPPDATA\Programs\SolaceSleep", "$env:LOCALAPPDATA\SolaceSleep" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{8E9A3F4C-7C1D-4E2B-9A61-3B7D2F5E1099}_is1' -Recurse -Force -ErrorAction SilentlyContinue
exit 0
