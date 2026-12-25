# Richtet den Dev-Abgleich als geplante Aufgabe ein (einrichten.cmd) oder entfernt ihn wieder (entfernen.cmd).
param([switch]$Entfernen, [int]$Port = 8099)
$ErrorActionPreference = 'Stop'
$Name = 'Planuebungsplatte Dev-Abgleich'

$ich = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $ich.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    $argumente = "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Port $Port"
    if ($Entfernen) { $argumente += ' -Entfernen' }
    Start-Process powershell.exe -Verb RunAs -ArgumentList $argumente
    return
}

try {
    $Ziel = Join-Path (Split-Path $PSScriptRoot -Parent) 'dev'

    # Vorhandene Aufgabe und ihren Server beenden
    if (Get-ScheduledTask -TaskName $Name -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $Name
        Unregister-ScheduledTask -TaskName $Name -Confirm:$false
        Start-Sleep -Seconds 2
    }
    $pidDatei = Join-Path $PSScriptRoot 'server.pid'
    if (Test-Path -LiteralPath $pidDatei) {
        $nummer, $start = (Get-Content -LiteralPath $pidDatei -Raw).Trim() -split '\|'
        $rest = Get-Process -Id ([int]$nummer) -ErrorAction SilentlyContinue
        if ($rest -and $rest.ProcessName -eq 'node' -and [Math]::Abs($rest.StartTime.ToFileTimeUtc() - [long]$start) -lt 20000000) { Stop-Process -Id $rest.Id -Force; $null = $rest.WaitForExit(10000) }
        Remove-Item -LiteralPath $pidDatei -Force
    }
    if ($Entfernen) { Write-Host 'Der Dev-Abgleich ist entfernt. Der Ordner "dev" bleibt unverändert.' -ForegroundColor Green; return }

    $node = (Get-Command node.exe -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (-not $node) { throw 'Node.js wurde nicht gefunden. Bitte zuerst Node.js 20 oder neuer für alle Benutzer installieren.' }
    if ($node -like "$env:SystemDrive\Users\*") { throw "Node.js liegt im Benutzerordner ($node). Die Aufgabe braucht eine Installation für alle Benutzer." }
    $belegt = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($belegt) { throw "Port $Port ist belegt durch $((Get-Process -Id $belegt.OwningProcess).ProcessName). Bitte zuerst das Fenster von start-windows.cmd schließen und dann erneut einrichten." }

    # Die Aufgabe läuft mit dem eingeschränkten Konto "Lokaler Dienst" und darf nur in diese beiden Ordner schreiben.
    $null = New-Item -ItemType Directory -Path $Ziel -Force
    foreach ($ordner in $Ziel, $PSScriptRoot) {
        & icacls.exe $ordner /grant '*S-1-5-19:(OI)(CI)M' /T /C /Q | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Schreibrechte für $ordner konnten nicht gesetzt werden." }
    }

    $befehl = "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$(Join-Path $PSScriptRoot 'abgleich.ps1')`" -Port $Port -Node `"$node`""
    $aktion = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -Argument $befehl
    $konto = New-ScheduledTaskPrincipal -UserId 'LOCALSERVICE' -LogonType ServiceAccount
    $regeln = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
    $null = Register-ScheduledTask -TaskName $Name -Action $aktion -Trigger (New-ScheduledTaskTrigger -AtStartup) -Principal $konto -Settings $regeln
    Start-ScheduledTask -TaskName $Name

    Write-Host 'Eingerichtet. Der erste Abgleich läuft ...'
    $antwort = $null
    for ($i = 0; $i -lt 40 -and -not $antwort; $i++) {
        Start-Sleep -Seconds 3
        try { $antwort = (New-Object Net.WebClient).DownloadString("http://127.0.0.1:$Port/dev-stand.txt").Trim() } catch { }
    }
    if ($antwort) { Write-Host "Der Dev-Server läuft auf Port $Port. Stand: $antwort" -ForegroundColor Green }
    else { Write-Host 'Der Dev-Server antwortet noch nicht. Bitte die letzten Zeilen an Claude schicken:' -ForegroundColor Yellow }
    Get-Content -LiteralPath (Join-Path $PSScriptRoot 'abgleich.log') -Tail 8 -Encoding UTF8 -ErrorAction SilentlyContinue
}
catch { Write-Host "Fehler: $_" -ForegroundColor Red }
finally { Read-Host 'Mit Eingabetaste schließen' | Out-Null }
