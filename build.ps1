$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$fw = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319"
$csc = Join-Path $fw "csc.exe"
$wpf = Join-Path $fw "WPF"
$outExe = Join-Path $root "Pluto_VFX_Suite.exe"

if (-not (Test-Path $csc)) {
    throw "未找到 .NET Framework 4.x 编译器: $csc"
}

Get-Process -Name "Pluto_VFX_Suite" -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue

& $csc /nologo /target:winexe /optimize+ /utf8output `
    /out:"$outExe" `
    /resource:"$(Join-Path $root 'src\MainWindow.xaml'),MainWindow.xaml" `
    /r:"$wpf\PresentationFramework.dll" `
    /r:"$wpf\PresentationCore.dll" `
    /r:"$wpf\WindowsBase.dll" `
    /r:"$fw\System.Xaml.dll" `
    /r:"$fw\System.Windows.Forms.dll" `
    /r:"$fw\System.Drawing.dll" `
    "$(Join-Path $root 'src\Program.cs')"

if ($LASTEXITCODE -ne 0) {
    throw "编译失败，退出码: $LASTEXITCODE"
}

$info = Get-Item $outExe
Write-Host ("✅ 编译成功: {0} ({1:N0} bytes)" -f $info.FullName, $info.Length) -ForegroundColor Green
