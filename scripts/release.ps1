# Builds the installer for publishing. The Rust compiler embeds source file paths in the exe (for
# panic messages); this maps them to neutral names, so the build doesn't reveal your user folder.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$cargo = if ($env:CARGO_HOME) { $env:CARGO_HOME } else { Join-Path $env:USERPROFILE '.cargo' }
$rustup = if ($env:RUSTUP_HOME) { $env:RUSTUP_HOME } else { Join-Path $env:USERPROFILE '.rustup' }
$sep = [char]0x1f
$env:CARGO_ENCODED_RUSTFLAGS = @("--remap-path-prefix=$cargo=cargo", "--remap-path-prefix=$rustup=rustup", "--remap-path-prefix=$root=capsmith") -join $sep
Push-Location $root
try { pnpm tauri build; if ($LASTEXITCODE) { throw "build failed ($LASTEXITCODE)" } } finally { Pop-Location; Remove-Item Env:CARGO_ENCODED_RUSTFLAGS }

# make sure nothing slipped through
$exe = Join-Path $root 'src-tauri\target\release\capsmith.exe'
$text = [Text.Encoding]::GetEncoding(28591).GetString([IO.File]::ReadAllBytes($exe))
$n = [regex]::Matches($text, [regex]::Escape($env:USERPROFILE), 'IgnoreCase').Count
if ($n) { throw "$exe still contains '$env:USERPROFILE' $n times" }
Write-Host "Installer: $root\src-tauri\target\release\bundle\nsis"
