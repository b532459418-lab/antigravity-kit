' antigravity-kit launcher
' Usage: wscript.exe //B //NoLogo launch-antigravity.vbs "D:\Antigravity\Antigravity.exe" [extra args...]
' 1) Starts the antigravity-codex-theme daemon if it is not already running.
' 2) Launches Antigravity with --remote-debugging-port=0 so the dashboard can attach.
Option Explicit

Dim sh, fso, wmi, procs, appExe, appArgs, daemonVbs, i

Set sh = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

If WScript.Arguments.Count < 1 Then
  WScript.Quit 1
End If

appExe = WScript.Arguments(0)
appArgs = "--remote-debugging-port=0"
For i = 1 To WScript.Arguments.Count - 1
  appArgs = appArgs & " """ & WScript.Arguments(i) & """"
Next

daemonVbs = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.gemini\antigravity\codex-theme\AntigravityCodexThemeDaemon.vbs"

' Self-heal: the Antigravity updater rewrites the Start menu shortcut back to the bare exe.
' Point it at this launcher again so the next Start menu / Windows Search launch also gets the dashboard.
On Error Resume Next
Dim startLnkPath, startLnk
startLnkPath = sh.SpecialFolders("Programs") & "\Antigravity.lnk"
If fso.FileExists(startLnkPath) Then
  Set startLnk = sh.CreateShortcut(startLnkPath)
  If InStr(1, startLnk.Arguments, "launch-antigravity.vbs", vbTextCompare) = 0 Then
    startLnk.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\System32\wscript.exe"
    startLnk.Arguments = "//B //NoLogo """ & WScript.ScriptFullName & """ """ & appExe & """"
    startLnk.WorkingDirectory = fso.GetParentFolderName(appExe)
    startLnk.IconLocation = appExe & ",0"
    startLnk.Save
  End If
End If
Err.Clear
On Error GoTo 0

If fso.FileExists(daemonVbs) Then
  On Error Resume Next
  Set wmi = GetObject("winmgmts:\\.\root\cimv2")
  Set procs = wmi.ExecQuery("SELECT ProcessId FROM Win32_Process WHERE Name='node.exe' AND CommandLine LIKE '%antigravity-codex-daemon%'")
  If Err.Number <> 0 Then
    Err.Clear
    sh.Run "wscript.exe //B //NoLogo """ & daemonVbs & """", 0, False
  ElseIf procs.Count = 0 Then
    sh.Run "wscript.exe //B //NoLogo """ & daemonVbs & """", 0, False
  End If
  On Error GoTo 0
End If

If fso.FileExists(appExe) Then
  sh.Run """" & appExe & """ " & appArgs, 1, False
End If
