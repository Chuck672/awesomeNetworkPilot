Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
root = fso.GetParentFolderName(fso.GetParentFolderName(WScript.ScriptFullName))
flag = ""
If WScript.Arguments.Count = 0 Then flag = " -AtLogon"
cmd = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & root & "\scripts\watchdog.ps1"" -Quiet" & flag
shell.Run cmd, 0, False
