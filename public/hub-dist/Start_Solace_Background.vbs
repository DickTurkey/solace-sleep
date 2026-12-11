' Solace Sleep - Silent Background Launcher for Windows PC (Zero Black Console Window!)
Option Explicit
Dim fso, sh, dir, pyw, hubPy, cfgFile, appUrl, text, re, m

Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = dir

pyw = dir & "\.venv\Scripts\pythonw.exe"
hubPy = dir & "\solace_hub.py"

If Not fso.FileExists(pyw) Then
  sh.Run """" & dir & "\Install_Windows.bat""", 1, False
  WScript.Quit 0
End If

' Cleanly stop any previous Solace Hub still using port 8765 (silently, zero window!)
sh.Run "powershell -NoProfile -WindowStyle Hidden -Command ""Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }""", 0, True

' Read private app URL from hub_config.json
appUrl = "https://solacesleep.us"
cfgFile = dir & "\hub_config.json"
If fso.FileExists(cfgFile) Then
  On Error Resume Next
  text = fso.OpenTextFile(cfgFile, 1).ReadAll
  Set re = New RegExp
  re.Pattern = """cloud_url""\s*:\s*""([^""]+)"""
  Set m = re.Execute(text)
  If m.Count > 0 Then
    If Len(m(0).SubMatches(0)) > 0 Then appUrl = m(0).SubMatches(0)
  End If
  On Error GoTo 0
End If

' Start Solace Bedroom Hub silently in the background via pythonw.exe (zero console window!)
sh.Run """" & pyw & """ """ & hubPy & """", 0, False
WScript.Sleep 1800

' Open Solace as a clean standalone desktop app window (Edge app mode or default browser)
On Error Resume Next
sh.Run "msedge --app=" & appUrl, 1, False
If Err.Number <> 0 Then
  Err.Clear
  sh.Run appUrl, 1, False
End If
On Error GoTo 0
