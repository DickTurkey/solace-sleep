; Solace Sleep - Windows installer (Inno Setup 6)
; Replaces any older version. Keeps the program that was there until the new one has answered:
; when it does not, SolaceSleep.exe --start-checked puts the one before back.
; Built with:  ISCC /DBuild=2026122503 /DHubDir=dist hub\solace_installer.iss

#define MyAppName "Solace Sleep"
#ifndef Build
  #define Build "0"
#endif
#ifndef HubDir
  #define HubDir "dist"
#endif
#define MyAppVersion Build
#define MyAppPublisher "Solace Sleep"
#define MyAppURL "https://solacesleep.us"
#define MyAppExeName "SolaceSleep.exe"
#define MyHubExeName "SolaceHub.exe"

[Setup]
AppId={{8E9A3F4C-7C1D-4E2B-9A61-3B7D2F5E1099}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
DefaultDirName={localappdata}\Programs\SolaceSleep
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
DisableWelcomePage=no
DisableDirPage=yes
DisableReadyPage=yes
PrivilegesRequired=lowest
SourceDir=..
OutputDir=dist_installer
OutputBaseFilename=SolaceSleepSetup
Compression=lzma2/normal
SolidCompression=yes
WizardStyle=modern
CloseApplications=no
SetupIconFile=hub\solace.ico
#if FileExists(AddBackslash(SourcePath) + "wizard.bmp")
WizardImageFile=hub\wizard.bmp
WizardSmallImageFile=hub\wizard_small.bmp
#endif
UninstallDisplayName={#MyAppName}
UninstallDisplayIcon={app}\solace.ico

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Messages]
WelcomeLabel1=Solace for your bedroom PC
WelcomeLabel2=This puts one small program on this PC. It talks to your lamps, remotes and armband, plays the sleep sound and wakes you.%n%nInstall it on the PC that stands in the bedroom and stays on at night.%n%nIt takes about a minute. Nothing in your room changes until you press Begin sleep.
WizardSelectTasks=Two small choices
SelectTasksDesc=How Solace starts
SelectTasksLabel2=Leave both on if you are not sure.
FinishedHeadingLabel=Solace is running
FinishedLabel=Solace opens next. Sign in once with your name and PIN.%n%nIf you are new, it then goes through your devices with you, one by one, and tries each of them.%n%nUpdates come by themselves later: Solace asks, you press Update.

[Tasks]
Name: "desktopicon"; Description: "Solace icon on the desktop"; GroupDescription: "To open it:"
Name: "startup"; Description: "Start with Windows, so a night also goes on after a restart"; GroupDescription: "In the background:"

[Files]
Source: "{#HubDir}\SolaceHub.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "dist\SolaceSleep.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "hub\solace.ico"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\Solace Sleep"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\solace.ico"
Name: "{group}\Stop Background Hub"; Filename: "{app}\{#MyAppExeName}"; Parameters: "--stop"; IconFilename: "{app}\solace.ico"
Name: "{group}\Uninstall Solace Sleep"; Filename: "{uninstallexe}"
Name: "{userdesktop}\Solace Sleep"; Filename: "{app}\{#MyAppExeName}"; IconFilename: "{app}\solace.ico"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "SolaceSleepHub"; ValueData: """{app}\{#MyAppExeName}"" --hub-only"; Flags: uninsdeletevalue; Tasks: startup

[Run]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--start-checked"; StatusMsg: "Starting Solace and checking that it answers..."; Flags: runhidden
Filename: "{app}\{#MyAppExeName}"; Description: "Open Solace now"; Flags: nowait postinstall skipifsilent

[UninstallDelete]
Type: files; Name: "{app}\SolaceHub.before.exe"
Type: files; Name: "{app}\SolaceHub.next.exe"
Type: files; Name: "{app}\*.part"

[UninstallRun]
Filename: "{app}\{#MyAppExeName}"; Parameters: "--stop"; Flags: runhidden; RunOnceId: "StopSolaceHub"

[Code]
var
  AboutPage: TWizardPage;
  Bluetooth, Tips: TNewStaticText;
  Looked: Boolean;

function IsUpgrade(): Boolean;
begin
  Result := FileExists(ExpandConstant('{localappdata}\Programs\SolaceSleep\SolaceHub.exe'));
end;

procedure InitializeWizard();
begin
  AboutPage := CreateCustomPage(wpWelcome, 'A look at this PC', 'What Solace needs from it');
  Bluetooth := TNewStaticText.Create(AboutPage);
  Bluetooth.Parent := AboutPage.Surface;
  Bluetooth.AutoSize := False;
  Bluetooth.WordWrap := True;
  Bluetooth.SetBounds(0, 0, AboutPage.SurfaceWidth, ScaleY(54));
  Bluetooth.Font.Style := [fsBold];
  Bluetooth.Caption := 'Looking for Bluetooth...';
  Tips := TNewStaticText.Create(AboutPage);
  Tips.Parent := AboutPage.Surface;
  Tips.AutoSize := False;
  Tips.WordWrap := True;
  Tips.SetBounds(0, ScaleY(62), AboutPage.SurfaceWidth, AboutPage.SurfaceHeight - ScaleY(62));
  Tips.Caption :=
    'Same Wi-Fi or router as your lamps, plugs and TV. Otherwise Solace can not find them.' + #13#10#13#10 +
    'On at night and plugged in. The screen may go dark. Solace keeps the PC awake, but closing the lid of a laptop still puts it to sleep.' + #13#10#13#10 +
    'If Windows asks whether SolaceHub may use the network, choose Allow, for private networks.';
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := (PageID = AboutPage.ID) and IsUpgrade();
end;

procedure CurPageChanged(CurPageID: Integer);
var
  Code: Integer;
begin
  if (CurPageID <> AboutPage.ID) or Looked or WizardSilent then
    Exit;
  Looked := True;
  WizardForm.Refresh;
  if Exec('powershell.exe', '-NoProfile -NonInteractive -Command "if (Get-PnpDevice -Class Bluetooth -Status OK -ErrorAction SilentlyContinue) { exit 0 } else { exit 3 }"', '', SW_HIDE, ewWaitUntilTerminated, Code) and (Code = 0) then
    Bluetooth.Caption := 'This PC has Bluetooth. Good, the armband needs it.'
  else if Code = 3 then
    Bluetooth.Caption := 'I see no Bluetooth on this PC, or it is switched off. The armband needs it. A Bluetooth USB stick for a few dollars is enough. You can go on and add it later.'
  else
    Bluetooth.Caption := 'The armband needs Bluetooth. I could not check whether this PC has it.';
end;

procedure CleanupPreviousVersions();
var
  ResultCode: Integer;
  PsCmd: String;
begin
  // Stop any running older SolaceHub.exe, Python solace_hub.py, or process on port 8765,
  // and remove old batch/zip shortcuts & extracted Solace-Bedroom-Hub folders cleanly.
  PsCmd :=
    '-NoProfile -WindowStyle Hidden -Command "' +
    'Stop-Process -Name SolaceHub,SolaceSleep -Force -ErrorAction SilentlyContinue; ' +
    'Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue }; ' +
    'Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like ''*solace_hub.py*'' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; ' +
    '$desk = [Environment]::GetFolderPath(''Desktop''); ' +
    '$start = [Environment]::GetFolderPath(''Startup''); ' +
    'Remove-Item (Join-Path $desk ''Solace Sleep.lnk'') -Force -ErrorAction SilentlyContinue; ' +
    'Remove-Item (Join-Path $start ''Solace*.lnk'') -Force -ErrorAction SilentlyContinue; ' +
    '$dl = Join-Path $env:USERPROFILE ''Downloads''; ' +
    'Get-ChildItem -Path $dl,$desk -Directory -Filter ''Solace-Bedroom-Hub*'' -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue' +
    '"';
  Exec('powershell.exe', PsCmd, '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  RefreshCode: Integer;
begin
  if CurStep = ssInstall then
  begin
    CleanupPreviousVersions();
    if FileExists(ExpandConstant('{app}\SolaceHub.exe')) then
      CopyFile(ExpandConstant('{app}\SolaceHub.exe'), ExpandConstant('{app}\SolaceHub.before.exe'), False);
  end;
  if CurStep = ssPostInstall then
  begin
    Exec('ie4uinit.exe', '-show', '', SW_HIDE, ewWaitUntilTerminated, RefreshCode);
  end;
end;
