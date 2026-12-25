# Dev-Abgleich der Digitalen Planübungsplatte
# Hält den Ordner "dev" neben diesem Ordner auf dem Stand des Entwicklungsbranches und betreibt dort den Server.
# Läuft als geplante Aufgabe, eingerichtet mit einrichten.cmd. Protokoll: abgleich.log
param(
    [string]$Repo = 'evilglazze/digitale-planuebungsplatte',
    [string]$Branch = 'claude/modest-shannon-61npl3',
    [int]$Port = 8099,
    [int]$Sekunden = 60,
    [string]$Node = 'node',
    [string]$Ziel = (Join-Path (Split-Path $PSScriptRoot -Parent) 'dev')
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
Add-Type -AssemblyName System.IO.Compression.FileSystem

$Protokoll = Join-Path $PSScriptRoot 'abgleich.log'
$StandDatei = Join-Path $PSScriptRoot 'stand.json'
$PidDatei = Join-Path $PSScriptRoot 'server.pid'
$Arbeit = Join-Path $PSScriptRoot 'arbeit'
$script:Server = $null
$script:Neustart = $false
$script:Abgelehnt = ''
$script:LetzterFehler = ''

function Schreibe([string]$Text) {
    if ((Test-Path -LiteralPath $Protokoll) -and (Get-Item -LiteralPath $Protokoll).Length -gt 1MB) { Move-Item -LiteralPath $Protokoll "$Protokoll.alt" -Force }
    Add-Content -LiteralPath $Protokoll -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $Text) -Encoding UTF8
}

# Ein früherer Lauf kann seinen Server zurückgelassen haben. Beendet wird nur genau dieser Prozess (Nummer und Startzeit auf zwei Sekunden genau).
function Beende-Rest {
    if (-not (Test-Path -LiteralPath $PidDatei)) { return }
    $nummer, $start = (Get-Content -LiteralPath $PidDatei -Raw).Trim() -split '\|'
    $rest = Get-Process -Id ([int]$nummer) -ErrorAction SilentlyContinue
    if ($rest -and $rest.ProcessName -eq 'node' -and [Math]::Abs($rest.StartTime.ToFileTimeUtc() - [long]$start) -lt 20000000) { Stop-Process -Id $rest.Id -Force; $null = $rest.WaitForExit(10000); Schreibe 'Server eines früheren Laufs beendet.' }
    Remove-Item -LiteralPath $PidDatei -Force
}

function Starte-Server {
    if (-not (Test-Path -LiteralPath (Join-Path $Ziel 'server/server.js'))) { return }
    $env:PORT = "$Port"
    $script:Server = Start-Process -FilePath $Node -ArgumentList 'server/server.js' -WorkingDirectory $Ziel -PassThru -NoNewWindow `
        -RedirectStandardOutput (Join-Path $PSScriptRoot 'server-ausgabe.log') -RedirectStandardError (Join-Path $PSScriptRoot 'server-fehler.log')
    $null = $script:Server.Handle
    Set-Content -LiteralPath $PidDatei -Value "$($script:Server.Id)|$($script:Server.StartTime.ToFileTimeUtc())"
    Start-Sleep -Seconds 2
    if ($script:Server.HasExited) { Schreibe 'Server ist beim Start abgebrochen, Grund siehe server-fehler.log. Nächster Versuch folgt.' }
    else { $script:Neustart = $false; Schreibe "Server gestartet (Port $Port)." }
}

function Stoppe-Server {
    if ($script:Server -and -not $script:Server.HasExited) { Stop-Process -Id $script:Server.Id -Force; $null = $script:Server.WaitForExit(10000); Schreibe 'Server beendet.' }
    $script:Server = $null
}

# Aktueller Commit des Branches über die Git-Schnittstelle: ohne Anmeldung und ohne Abruflimit der GitHub-API.
function Lies-Commit {
    $netz = New-Object Net.WebClient
    try { $text = [Text.Encoding]::UTF8.GetString($netz.DownloadData("https://github.com/$Repo.git/info/refs?service=git-upload-pack")) } finally { $netz.Dispose() }
    $treffer = [regex]::Match($text, '([0-9a-f]{40}) refs/heads/' + [regex]::Escape($Branch) + '(?=[\r\n\0])')
    if (-not $treffer.Success) { throw "Branch $Branch wurde auf GitHub nicht gefunden." }
    $treffer.Groups[1].Value
}

function Lies-Stand {
    if (Test-Path -LiteralPath $StandDatei) { try { return Get-Content -LiteralPath $StandDatei -Raw -Encoding UTF8 | ConvertFrom-Json } catch { } }
    [pscustomobject]@{ commit = ''; dateien = @() }
}

function Gleiche-Ab {
    $commit = Lies-Commit
    $stand = Lies-Stand
    if ($commit -eq $stand.commit -or $commit -eq $script:Abgelehnt) { return }

    if (Test-Path -LiteralPath $Arbeit) { Remove-Item -LiteralPath $Arbeit -Recurse -Force }
    $null = New-Item -ItemType Directory -Path $Arbeit
    $zip = Join-Path $Arbeit 'stand.zip'
    $netz = New-Object Net.WebClient
    try { $netz.DownloadFile("https://codeload.github.com/$Repo/zip/$commit", $zip) } finally { $netz.Dispose() }
    [IO.Compression.ZipFile]::ExtractToDirectory($zip, (Join-Path $Arbeit 'neu'))
    $quelle = @(Get-ChildItem -LiteralPath (Join-Path $Arbeit 'neu') -Directory)[0].FullName

    # Nur einen vollständigen, lesbaren Stand übernehmen
    $pruefling = Join-Path $quelle 'server/server.js'
    $gut = (Test-Path -LiteralPath $pruefling) -and (Test-Path -LiteralPath (Join-Path $quelle 'public/index.html'))
    if ($gut) { $pruefung = Start-Process -FilePath $Node -ArgumentList '--check', 'server/server.js' -WorkingDirectory $quelle -PassThru -Wait -NoNewWindow; $gut = $pruefung.ExitCode -eq 0 }
    if (-not $gut) { $script:Abgelehnt = $commit; Schreibe "Stand $($commit.Substring(0,7)) ist fehlerhaft und wird nicht übernommen."; return }

    # data/ gehört dem Dev-Server: nur anlegen, wenn es noch fehlt, sonst nie anfassen
    $datenDa = Test-Path -LiteralPath (Join-Path $Ziel 'data')
    $dateien = @(Get-ChildItem -LiteralPath $quelle -Recurse -File -Force | ForEach-Object { $_.FullName.Substring($quelle.Length + 1).Replace('\', '/') } | Where-Object { -not ($datenDa -and $_ -like 'data/*') })
    $neu = @($dateien | Where-Object {
        $alt = Join-Path $Ziel $_
        -not (Test-Path -LiteralPath $alt) -or (Get-FileHash -LiteralPath $alt).Hash -ne (Get-FileHash -LiteralPath (Join-Path $quelle $_)).Hash
    })
    # Entfernt wird nur, was ein früherer Abgleich selbst angelegt hat und was es im Repo nicht mehr gibt
    $weg = @($stand.dateien | Where-Object { $_ -and $_ -notlike 'data/*' -and $dateien -cnotcontains $_ -and $dateien -notcontains $_ })

    if (@($neu + $weg | Where-Object { $_ -like 'server/*' -or $_ -like 'node_modules/*' -or $_ -eq 'package.json' }).Count) { $script:Neustart = $true }
    if ($script:Neustart) { Stoppe-Server }
    foreach ($datei in $neu) {
        $pfad = Join-Path $Ziel $datei
        $null = New-Item -ItemType Directory -Path (Split-Path $pfad -Parent) -Force
        Copy-Item -LiteralPath (Join-Path $quelle $datei) -Destination $pfad -Force
    }
    foreach ($datei in $weg) { $pfad = Join-Path $Ziel $datei; if (Test-Path -LiteralPath $pfad) { Remove-Item -LiteralPath $pfad -Force } }

    [IO.File]::WriteAllText((Join-Path $Ziel 'public/dev-stand.txt'), ("{0}  {1:dd.MM.yyyy HH:mm:ss}" -f $commit.Substring(0, 7), (Get-Date)))
    @{ commit = $commit; dateien = @($dateien | Where-Object { $_ -notlike 'data/*' }) } | ConvertTo-Json | Set-Content -LiteralPath $StandDatei -Encoding UTF8
    Remove-Item -LiteralPath $Arbeit -Recurse -Force
    Schreibe "Stand $($commit.Substring(0,7)) übernommen: $($neu.Count) Dateien neu oder geändert, $($weg.Count) entfernt."
}

$null = New-Item -ItemType Directory -Path $Ziel -Force
Schreibe "Abgleich gestartet: $Branch -> $Ziel"
Beende-Rest
try {
    while ($true) {
        try { Gleiche-Ab; $script:LetzterFehler = '' }
        catch {
            # Denselben Fehler nur einmal melden, zum Beispiel bei längerem Netzausfall
            if ("$_" -ne $script:LetzterFehler) { $script:LetzterFehler = "$_"; Schreibe "Abgleich fehlgeschlagen, wird wiederholt: $_" }
        }
        try { if (-not $script:Server -or $script:Server.HasExited) { Starte-Server } } catch { Schreibe "Server konnte nicht gestartet werden: $_" }
        Start-Sleep -Seconds $Sekunden
    }
}
finally { Stoppe-Server }
