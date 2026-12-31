# EXPERIMENTAL: opens a new chat in Claude Desktop, then starts Windows voice typing (Win+H),
# which types what you say into the focused input field. Not an official Claude feature.
$ErrorActionPreference = 'Stop'
Start-Process 'claude://claude.ai/new'
Start-Sleep -Milliseconds 2000

Add-Type -Namespace EdgeDeck -Name Keys -MemberDefinition @'
[System.Runtime.InteropServices.DllImport("user32.dll")]
public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);
'@
$KEYUP = 2
[EdgeDeck.Keys]::keybd_event(0x5B, 0, 0, [UIntPtr]::Zero)      # Win down
[EdgeDeck.Keys]::keybd_event(0x48, 0, 0, [UIntPtr]::Zero)      # H down
[EdgeDeck.Keys]::keybd_event(0x48, 0, $KEYUP, [UIntPtr]::Zero) # H up
[EdgeDeck.Keys]::keybd_event(0x5B, 0, $KEYUP, [UIntPtr]::Zero) # Win up
