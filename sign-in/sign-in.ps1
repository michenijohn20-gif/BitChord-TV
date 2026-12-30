# Signs BitChord on a Samsung TV in to YouTube Music.
#
# You sign in on Google's own page, in a new, empty browser profile. This script
# then opens that profile once more, out of sight, reads the cookies YouTube
# Music itself would be sent, encrypts them with the code on the TV and sends
# them to the TV over your own network. Nothing is written down or sent anywhere
# else, and the profile is deleted at the end. Your password is never seen.
#
# Kept to plain ASCII: Windows PowerShell misreads anything else.

$ErrorActionPreference = 'Stop'
$Port = 38918

function Find-Browser {
    # Edge comes with Windows; Chrome is the fallback.
    foreach ($path in "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe", "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
        "$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") {
        if (Test-Path -LiteralPath $path) { return $path }
    }
    throw 'Microsoft Edge or Google Chrome is needed, and neither was found.'
}

function Start-Browser([string]$Browser, [string]$Folder, [string[]]$More) {
    $all = @("--user-data-dir=`"$Folder`"", '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--disable-sync') + $More
    Start-Process -FilePath $Browser -ArgumentList $all -PassThru
}

# One question to the browser over its debugging socket, on this computer only.
function Invoke-Browser($Socket, [int]$Id, [string]$Method, $Params) {
    $none = [Threading.CancellationToken]::None
    $limit = New-Object Threading.CancellationTokenSource 20000
    $ask = [Text.Encoding]::UTF8.GetBytes((@{ id = $Id; method = $Method; params = $Params } | ConvertTo-Json -Compress -Depth 6))
    [void]$Socket.SendAsync((New-Object ArraySegment[byte] (, $ask)), 'Text', $true, $none).GetAwaiter().GetResult()
    $buffer = New-Object byte[] 65536
    while ($true) {
        $whole = New-Object IO.MemoryStream
        do {
            $got = $Socket.ReceiveAsync((New-Object ArraySegment[byte] (, $buffer)), $limit.Token).GetAwaiter().GetResult()
            $whole.Write($buffer, 0, $got.Count)
        } until ($got.EndOfMessage)
        $answer = [Text.Encoding]::UTF8.GetString($whole.ToArray()) | ConvertFrom-Json
        if ($answer.id -eq $Id) { return $answer.result }
    }
}

# What the signed-in page says about itself, and the cookies it is sent. $null when it is not signed in.
function Read-Session([string]$Browser, [string]$Folder) {
    $portFile = Join-Path $Folder 'DevToolsActivePort'
    if (Test-Path -LiteralPath $portFile) { Remove-Item -LiteralPath $portFile }
    $process = Start-Browser $Browser $Folder @('--headless=new', '--remote-debugging-port=0', 'https://music.youtube.com/')
    $socket = $null
    try {
        for ($i = 0; $i -lt 60 -and -not (Test-Path -LiteralPath $portFile); $i++) { Start-Sleep -Milliseconds 250 }
        if (-not (Test-Path -LiteralPath $portFile)) { throw 'The browser did not start. Close it completely and try again.' }
        $debug = @(Get-Content -LiteralPath $portFile)[0]
        $page = $null
        for ($i = 0; $i -lt 40 -and -not $page; $i++) {
            Start-Sleep -Milliseconds 250
            try { $page = @(Invoke-RestMethod "http://127.0.0.1:$debug/json" -TimeoutSec 5 | ForEach-Object { $_ } | Where-Object { $_.type -eq 'page' })[0] } catch { }
        }
        if (-not $page) { throw 'The browser did not open YouTube Music.' }
        $socket = New-Object Net.WebSockets.ClientWebSocket
        [void]$socket.ConnectAsync([Uri]$page.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        $probe = "(function(){try{if(location.origin!=='https://music.youtube.com'||!window.ytcfg)return '';var g=function(k){var v=window.ytcfg.get(k);return v===undefined||v===null?'':String(v)};" +
            "return JSON.stringify({loggedIn:!!window.ytcfg.get('LOGGED_IN'),pageId:g('DELEGATED_SESSION_ID'),authUser:g('SESSION_INDEX'),visitorData:g('VISITOR_DATA')})}catch(e){return ''}})()"
        $config = $null
        for ($i = 0; $i -lt 40; $i++) {
            $said = (Invoke-Browser $socket (100 + $i) 'Runtime.evaluate' @{ expression = $probe; returnByValue = $true }).result.value
            if ($said) { $config = $said | ConvertFrom-Json; if ($config.loggedIn) { break } elseif ($i -gt 8) { break } }
            Start-Sleep -Milliseconds 500
        }
        if (-not $config -or -not $config.loggedIn) { return $null }
        $cookies = (Invoke-Browser $socket 1 'Network.getCookies' @{ urls = @('https://music.youtube.com/') }).cookies
        $pairs = @($cookies | ForEach-Object { $_.name + '=' + $_.value })
        if (-not ($cookies | Where-Object { $_.name -match '^(SAPISID|__Secure-[13]PAPISID)$' })) { return $null }
        return @{ cookie = ($pairs -join '; '); pageId = $config.pageId; authUser = $config.authUser; visitorData = $config.visitorData }
    } finally {
        if ($socket) { try { [void](Invoke-Browser $socket 2 'Browser.close' @{}) } catch { }; $socket.Dispose() }
        if (-not $process.WaitForExit(5000)) { try { $process.Kill() } catch { } }
    }
}

function Protect-Session([hashtable]$Session, [string]$Code) {
    $random = [Security.Cryptography.RandomNumberGenerator]::Create()
    $salt = New-Object byte[] 16; $iv = New-Object byte[] 16
    $random.GetBytes($salt); $random.GetBytes($iv)
    $derive = New-Object Security.Cryptography.Rfc2898DeriveBytes ([Text.Encoding]::ASCII.GetBytes($Code)), $salt, 100000, ([Security.Cryptography.HashAlgorithmName]::SHA256)
    [byte[]]$cipherKey = $derive.GetBytes(32); [byte[]]$macKey = $derive.GetBytes(32)
    $aes = [Security.Cryptography.Aes]::Create()
    $aes.Mode = 'CBC'; $aes.Padding = 'PKCS7'; $aes.Key = $cipherKey; $aes.IV = $iv
    $plain = [Text.Encoding]::UTF8.GetBytes(($Session | ConvertTo-Json -Compress))
    [byte[]]$data = $aes.CreateEncryptor().TransformFinalBlock($plain, 0, $plain.Length)
    $hmac = New-Object Security.Cryptography.HMACSHA256 (, $macKey)
    [byte[]]$mac = $hmac.ComputeHash([byte[]]($salt + $iv + $data))
    @{ salt = [Convert]::ToBase64String($salt); iv = [Convert]::ToBase64String($iv); data = [Convert]::ToBase64String($data); mac = [Convert]::ToBase64String($mac) } | ConvertTo-Json -Compress
}

# Returns @{ ok; name; error }.
function Send-Session([hashtable]$Session, [string]$Address, [string]$Code) {
    $request = [Net.HttpWebRequest][Net.WebRequest]::Create("http://${Address}:$Port/signin")
    $request.Method = 'POST'; $request.ContentType = 'application/json'; $request.Timeout = 60000; $request.Proxy = $null; $request.AllowAutoRedirect = $false
    $request.ServicePoint.Expect100Continue = $false
    $bytes = [Text.Encoding]::ASCII.GetBytes((Protect-Session $Session $Code))
    try {
        $stream = $request.GetRequestStream(); $stream.Write($bytes, 0, $bytes.Length); $stream.Close()
        $response = $request.GetResponse()
    } catch {
        # PowerShell wraps the .NET error; the TV's own answer is inside it.
        $inner = $_.Exception; while ($inner.InnerException -and $inner -isnot [Net.WebException]) { $inner = $inner.InnerException }
        $response = $inner.Response
        if (-not $response) { return @{ ok = $false; error = "The TV did not answer at $Address. Check the address, that the sign-in page is open on the TV, and that both are on the same network." } }
    }
    $reader = New-Object IO.StreamReader ($response.GetResponseStream()), ([Text.Encoding]::UTF8)
    $said = $reader.ReadToEnd(); $reader.Close()
    try { $answer = $said | ConvertFrom-Json } catch { return @{ ok = $false; error = 'Something other than BitChord answered at that address.' } }
    return @{ ok = [bool]$answer.ok; name = $answer.name; error = $answer.error }
}

function Start-SignIn {
    $browser = Find-Browser
    $folder = Join-Path ([IO.Path]::GetTempPath()) ('BitChordSignIn-' + [Guid]::NewGuid().ToString('N'))
    [void](New-Item -ItemType Directory -Path $folder)
    $session = $null
    try {
        Write-Host ''
        Write-Host '  BitChord TV: sign in with Google' -ForegroundColor Cyan
        Write-Host ''
        Write-Host '  This puts a Google sign-in on your TV. It can do more than play music, so a'
        Write-Host '  separate Google account is safest. Anyone who can get into the TV''s storage'
        Write-Host '  could use it. You can end it at myaccount.google.com/device-activity.'
        while (-not $session) {
            Write-Host ''
            Write-Host '  1. A browser window is opening. Sign in there and wait for YouTube Music to show.' -ForegroundColor White
            Write-Host '     Then CLOSE that window to go on.' -ForegroundColor White
            $window = Start-Browser $browser $folder @('--new-window', 'https://accounts.google.com/ServiceLogin?ltmpl=music&service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F')
            $window.WaitForExit()
            Write-Host '     Reading the sign-in...'
            $session = Read-Session $browser $folder
            if (-not $session) {
                Write-Host '     YouTube Music is not signed in yet.' -ForegroundColor Yellow
                if ((Read-Host '     Press Enter to try again, or type Q to stop') -match '^\s*q') { return }
            }
        }
        Write-Host ''
        Write-Host '  2. On the TV, open BitChord > Settings > Google account.' -ForegroundColor White
        $address = ''
        while ($true) {
            $typed = (Read-Host $(if ($address) { "     TV address (Enter for $address)" } else { '     TV address' })).Trim()
            if ($typed) { $address = $typed }
            $ip = $null
            if ($address -notmatch '^\d{1,3}(\.\d{1,3}){3}$' -or -not [Net.IPAddress]::TryParse($address, [ref]$ip)) { Write-Host '     That should look like 192.168.1.20' -ForegroundColor Yellow; $address = ''; continue }
            $code = ((Read-Host '     Code') -replace '[^A-Za-z0-9]', '').ToUpperInvariant()
            if ($code.Length -ne 10) { Write-Host '     The code has ten letters and numbers.' -ForegroundColor Yellow; continue }
            Write-Host '     Sending...'
            $answer = Send-Session $session $address $code
            if ($answer.ok) { Write-Host ''; Write-Host "  Done. The TV is signed in as $($answer.name)." -ForegroundColor Green; return }
            Write-Host "     $($answer.error)" -ForegroundColor Yellow
        }
    } catch {
        Write-Host "  That did not work: $($_.Exception.Message)" -ForegroundColor Red
    } finally {
        $session = $null
        for ($i = 0; $i -lt 12 -and (Test-Path -LiteralPath $folder); $i++) { try { Remove-Item -LiteralPath $folder -Recurse -Force } catch { Start-Sleep -Milliseconds 500 } }
        if (Test-Path -LiteralPath $folder) { Write-Host "  Please delete this folder yourself, it holds the sign-in: $folder" -ForegroundColor Red }
    }
}

# Dot-sourcing gives the pieces without running them.
if ($MyInvocation.InvocationName -ne '.') { Start-SignIn }