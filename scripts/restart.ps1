$ErrorActionPreference = 'SilentlyContinue'

$ports = 18789, 18790
foreach ($port in $ports) {
    $conns = Get-NetTCPConnection -LocalPort $port -State Listen
    foreach ($c in $conns) {
        try { Stop-Process -Id $c.OwningProcess -Force } catch {}
    }
}

Start-Process -FilePath "npm.cmd" -ArgumentList "run","dev" -WorkingDirectory (Get-Location).Path -WindowStyle Hidden
Write-Output "Restarted dev server."
