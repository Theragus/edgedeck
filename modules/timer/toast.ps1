# Shows a Windows notification with the Windows alarm sound (stays until dismissed).
# Used by the timer module. Texts come in as arguments and are XML-escaped here.
param([string]$Title = 'Timer', [string]$Body = '')

$ErrorActionPreference = 'Stop'
$null = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.UI.Notifications.ToastNotification, Windows.UI.Notifications, ContentType = WindowsRuntime]
$null = [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime]

$t = [System.Security.SecurityElement]::Escape($Title)
$b = [System.Security.SecurityElement]::Escape($Body)
# scenario "alarm": stays on screen and repeats the sound until it is dismissed
$xmlText = @"
<toast scenario="alarm" duration="long">
  <visual><binding template="ToastGeneric"><text>$t</text><text>$b</text></binding></visual>
  <actions><action activationType="system" arguments="dismiss" content="OK"/></actions>
  <audio src="ms-winsoundevent:Notification.Looping.Alarm" loop="true"/>
</toast>
"@
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($xmlText)
$toast = New-Object Windows.UI.Notifications.ToastNotification $xml
# Windows PowerShell's own app id: notifications appear as "Windows PowerShell"
$appId = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\WindowsPowerShell\v1.0\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId).Show($toast)
