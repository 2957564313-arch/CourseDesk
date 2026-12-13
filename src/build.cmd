@echo off
setlocal
pushd "%~dp0.." || exit /b 1
set "csc=%SystemRoot%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if not exist Microsoft.Web.WebView2.Core.dll goto restore
if not exist Microsoft.Web.WebView2.WinForms.dll goto restore
if not exist WebView2Loader.dll goto restore
goto build

:restore
if not exist obj mkdir obj
"%csc%" /nologo /optimize+ /codepage:65001 /r:System.IO.Compression.dll /out:obj\RestoreWebView2.exe src\RestoreWebView2.cs
if errorlevel 1 goto done
obj\RestoreWebView2.exe
if errorlevel 1 goto done

:build
"%csc%" /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:CourseDesk.exe /r:Microsoft.Web.WebView2.Core.dll /r:Microsoft.Web.WebView2.WinForms.dll /r:System.Web.Extensions.dll /r:System.Security.dll /r:System.Web.dll /resource:src\index.html,index /resource:src\app.js,app /resource:src\extract.js,extract /resource:src\style.css,style src\Program.cs src\Export.cs
:done
set result=%errorlevel%
popd
exit /b %result%
