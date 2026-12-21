# Publishes site\ to wordfinder.erictotten.net on SiteGround over SSH/SCP.
# Uses the "erictotten" host in ~/.ssh/config (key: ~/.ssh/erictotten_siteground).
#
# 1. Refuses to run if site\ has uncommitted changes, or if the tests fail.
# 2. Saves the whole live folder to backup\<timestamp>.tgz.
# 3. Makes the live folder match site\ exactly: new and changed files are copied in,
#    and files that are no longer in site\ are removed (.well-known is always kept).
#    The uploaded copy gets ?v=<commit> on its CSS/JS URLs (site\ itself is untouched),
#    because SiteGround caches those files in browsers for a year regardless of .htaccess.
# 4. Flushes SiteGround's cache for the subdomain.
#
# To roll back, extract a backup over the live folder:
#   scp backup\<stamp>.tgz erictotten:/tmp/ ; ssh erictotten "tar xzf /tmp/<stamp>.tgz -C www/wordfinder.erictotten.net/public_html"
$ErrorActionPreference = 'Stop'
$root     = $PSScriptRoot
$site     = Join-Path $root 'site'
$remote   = 'www/wordfinder.erictotten.net/public_html'
$domainId = 19   # wordfinder.erictotten.net (site-tools-client -j domain-all list)
$stamp    = Get-Date -Format 'yyyyMMdd-HHmmss'
$sshOpts  = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=2')

function Invoke-Checked([string]$what, [scriptblock]$cmd) {
    & $cmd
    if ($LASTEXITCODE -ne 0) { throw "$what failed with exit code $LASTEXITCODE" }
}

if (git -C $root status --porcelain -- site) {
    throw 'site\ has uncommitted changes; commit them first so the live site matches a commit.'
}
$sha = (git -C $root rev-parse --short HEAD).Trim()

Write-Host 'Running tests'
Invoke-Checked 'Tests' { node --test (Join-Path $root 'tests') | Out-Null }

# Back up the live folder (built on the server and copied down, so the bytes stay intact)
$backupDir = Join-Path $root 'backup'
New-Item -ItemType Directory -Force $backupDir | Out-Null
$backup = Join-Path $backupDir "$stamp.tgz"
Invoke-Checked 'Backup' { ssh @sshOpts erictotten "tar czf /tmp/wf-backup-$stamp.tgz -C $remote ." }
Invoke-Checked 'Backup download' { scp @sshOpts -q "erictotten:/tmp/wf-backup-$stamp.tgz" $backup }
Write-Host "Backed up the live site to backup\$stamp.tgz"

# Bundle site\ and the remote install script (written with LF line endings for bash)
$work = Join-Path $env:TEMP "wordfinder-deploy-$stamp"
New-Item -ItemType Directory -Force $work | Out-Null
try {
    # SiteGround's nginx serves .js/.css with a one-year max-age and ignores .htaccess
    # headers, so give every app file a per-commit URL in the uploaded copy.
    $stage = Join-Path $work 'site'
    Copy-Item -Recurse $site $stage
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    function Set-Version([string]$file, [string[]]$urls) {
        $path = Join-Path $stage $file
        $text = [IO.File]::ReadAllText($path, $utf8)
        foreach ($u in $urls) {
            $quoted = "'$u'", "`"$u`""
            $hit = $quoted | Where-Object { $text.Contains($_) }
            if (-not $hit) { throw "Version stamp: $u not found in $file" }
            foreach ($q in $hit) { $text = $text.Replace($q, $q.Insert($q.Length - 1, "?v=$sha")) }
        }
        [IO.File]::WriteAllText($path, $text, $utf8)
    }
    Set-Version 'index.html'           @('/css/styles.css', '/js/wordfinder.js')
    Set-Version 'js\wordfinder.js'     @('./engine.js', '/js/search-worker.js')
    Set-Version 'js\search-worker.js'  @('./engine.js')
    Set-Version 'sw.js'                @('/css/styles.css', '/js/engine.js', '/js/search-worker.js', '/js/wordfinder.js')
    # A new app cache per deploy, so the service worker drops the previous release's files
    $swPath = Join-Path $stage 'sw.js'
    $sw = [IO.File]::ReadAllText($swPath, $utf8)
    if ($sw -notmatch "const APP_CACHE = '([^']+)'") { throw 'Version stamp: APP_CACHE not found in sw.js' }
    [IO.File]::WriteAllText($swPath, ($sw -replace "const APP_CACHE = '([^']+)'", "const APP_CACHE = '`$1-$sha'"), $utf8)

    $bundle = Join-Path $work 'site.tgz'
    Invoke-Checked 'Bundling site' { tar -czf $bundle -C $stage . }

    $install = @"
set -eu
cd "$remote"
stage=`$(mktemp -d /tmp/wf-stage.XXXXXX)
trap 'rm -rf -- "`$stage" /tmp/wf-site-$stamp.tgz /tmp/wf-install-$stamp.sh /tmp/wf-backup-$stamp.tgz' EXIT
tar xzf /tmp/wf-site-$stamp.tgz -C "`$stage"
find "`$stage" -type d -exec chmod 755 {} +
find "`$stage" -type f -exec chmod 644 {} +
cp -a "`$stage"/. .
( cd "`$stage" && find . -type f | sort ) > "`$stage.keep"
find . -type f -not -path './.well-known/*' | sort | comm -23 - "`$stage.keep" | while IFS= read -r f; do
    rm -f -- "`$f"; echo "removed `$f"
done
rm -f -- "`$stage.keep"
find . -mindepth 1 -type d -empty -not -path './.well-known*' -delete
echo "installed `$(cd "`$stage" && find . -type f | wc -l) files"
"@
    [IO.File]::WriteAllText((Join-Path $work 'install.sh'), ($install -replace "`r`n", "`n"))

    Invoke-Checked 'Upload' { scp @sshOpts -q $bundle "erictotten:/tmp/wf-site-$stamp.tgz" }
    Invoke-Checked 'Upload' { scp @sshOpts -q (Join-Path $work 'install.sh') "erictotten:/tmp/wf-install-$stamp.sh" }
    Invoke-Checked 'Install' { ssh @sshOpts erictotten "bash /tmp/wf-install-$stamp.sh" }
} finally {
    Remove-Item -Recurse -Force $work -ErrorAction SilentlyContinue
}

# SiteGround's caches keep serving old files until they are flushed
$flush = ssh @sshOpts erictotten "site-tools-client -j domain-all update id=$domainId flush_cache=1"
if ($LASTEXITCODE -ne 0 -or ($flush -join "`n") -notmatch '"msg"\s*:\s*"OK"') {
    Write-Warning "Deployed, but the cache flush failed. Flush it in Site Tools > Speed > Caching.`n$flush"
} else {
    Write-Host 'Flushed the SiteGround cache.'
}

Write-Host "Deployed $sha to https://wordfinder.erictotten.net/ (previous site: backup\$stamp.tgz)"
