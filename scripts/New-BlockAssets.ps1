param(
  [Parameter(Mandatory)] [string] $ClientJar,
  [Parameter(Mandatory)] [string] $Output,
  [string] $RussianLanguage
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.IO.Compression.FileSystem
$work = Join-Path ([IO.Path]::GetTempPath()) ('blocklens-assets-' + [guid]::NewGuid().ToString('N'))
[void][IO.Directory]::CreateDirectory($work)
$outputPath = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
try {
  $archive = [IO.Compression.ZipFile]::OpenRead((Resolve-Path -LiteralPath $ClientJar).Path)
  try {
    foreach ($entry in $archive.Entries) {
      if ($entry.FullName -match '^assets/minecraft/(textures/block/[a-z0-9_.-]+\.png|models/block/[a-z0-9_.-]+\.json|blockstates/[a-z0-9_.-]+\.json)$') {
        $target = Join-Path $work $Matches[1]
      } elseif ($entry.FullName -eq 'assets/minecraft/lang/en_us.json') {
        $target = Join-Path $work 'en_us.json'
      } else {
        continue
      }
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry,$target,$true)
    }
  } finally { $archive.Dispose() }
  $tiles = @(Get-ChildItem (Join-Path $work 'textures/block') -Filter '*.png' | Sort-Object Name)
  if (!$tiles.Count -or $tiles.Count -gt 4095) { throw 'Expected 1–4095 block textures in the Minecraft JAR.' }
  $bitmap = [Drawing.Bitmap]::new(1024,1024)
  try {
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    try {
      $graphics.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::NearestNeighbor
      $graphics.PixelOffsetMode = [Drawing.Drawing2D.PixelOffsetMode]::Half
      $graphics.CompositingMode = [Drawing.Drawing2D.CompositingMode]::SourceCopy
      for ($i=0; $i -lt $tiles.Count; $i++) {
        $image = [Drawing.Image]::FromFile($tiles[$i].FullName)
        try {
          $rect = [Drawing.Rectangle]::new(($i % 64)*16, [Math]::Floor($i/64)*16,16,16)
          $graphics.DrawImage($image,$rect,0,0,$image.Width,[Math]::Min($image.Width,$image.Height),[Drawing.GraphicsUnit]::Pixel)
        } finally { $image.Dispose() }
      }
      $graphics.FillRectangle([Drawing.Brushes]::White,1008,1008,16,16)
    } finally { $graphics.Dispose() }
    $opacity = @(
      for ($i=0; $i -lt $tiles.Count; $i++) {
        $solid = $true
        $left = ($i % 64)*16
        $top = [Math]::Floor($i/64)*16
        for ($y=0; $y -lt 16 -and $solid; $y++) {
          for ($x=0; $x -lt 16; $x++) {
            if ($bitmap.GetPixel($left+$x,$top+$y).A -ne 255) { $solid = $false; break }
          }
        }
        $solid
      }
    )
    $bitmap.Save((Join-Path $work 'blocks.png'),[Drawing.Imaging.ImageFormat]::Png)
  } finally { $bitmap.Dispose() }
  ConvertTo-Json -InputObject @($tiles.BaseName) -Compress | Set-Content (Join-Path $work 'texture-names.json') -Encoding utf8NoBOM
  ConvertTo-Json -InputObject $opacity -Compress | Set-Content (Join-Path $work 'texture-opacity.json') -Encoding utf8NoBOM
  $arguments = @((Join-Path $PSScriptRoot 'minecraft-assets.cjs'),$work,$outputPath)
  if ($RussianLanguage) { $arguments += (Resolve-Path -LiteralPath $RussianLanguage).Path }
  & node @arguments
  if ($LASTEXITCODE -ne 0) { throw 'Asset generation failed.' }
} finally {
  $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\','/') + [IO.Path]::DirectorySeparatorChar
  $scratch = [IO.Path]::GetFullPath($work)
  if ($scratch.StartsWith($tempRoot,[StringComparison]::OrdinalIgnoreCase) -and [IO.Path]::GetFileName($scratch) -match '^blocklens-assets-[a-f0-9]{32}$') {
    Remove-Item -LiteralPath $scratch -Recurse -Force
  }
}
