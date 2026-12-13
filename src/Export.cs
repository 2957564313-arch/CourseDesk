using System;
using System.Text;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Text.RegularExpressions;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class Desk {
    readonly string ExportRoot=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),"课簿导出");
    // The browser owns the login state. No cookie values are copied into application storage.
    async Task Remember(){
        var jar=reader.CoreWebView2.CookieManager;
        var list=await jar.GetCookiesAsync(Home);
        foreach(var item in list){
            if(!item.IsSession || !item.Domain.TrimStart('.').Equals("chaoxing.com",StringComparison.OrdinalIgnoreCase))continue;
            item.Expires=DateTime.UtcNow.AddDays(14);
            jar.AddOrUpdateCookie(item);
        }
    }
    string CachePath{get{return Path.Combine(Path.GetDirectoryName(profile),"courses.dat");}}
    string Snapshots(Msg m){
        string path=CachePath;
        var scope=System.Security.Cryptography.DataProtectionScope.CurrentUser;
        if(m.body==null){
            if(!File.Exists(path))return "null";
            try{return Encoding.UTF8.GetString(System.Security.Cryptography.ProtectedData.Unprotect(File.ReadAllBytes(path),null,scope));}
            catch{return "null";}
        }
        var bytes=System.Security.Cryptography.ProtectedData.Protect(Encoding.UTF8.GetBytes(m.body),null,scope);
        string temp=path+"."+Guid.NewGuid().ToString("N");
        File.WriteAllBytes(temp,bytes);
        if(File.Exists(path))File.Replace(temp,path,null);else File.Move(temp,path);
        return "true";
    }
    async Task<string> AssetLinks(CoreWebView2 r,string address){
        if(!new Uri(address).AbsolutePath.EndsWith("/knowledge/cards"))throw new Exception("请重新读取章节。");
        string source=@"(()=>{const out=[];window.__deskAssets=undefined;
          for(const el of document.querySelectorAll('iframe[module],iframe[data]')){
            let o;try{o=JSON.parse(el.getAttribute('data')||'{}')}catch{continue}
            if(!o || /video|audio|work|exam|live|image/i.test(el.getAttribute('module')||o.module||''))continue;
            let id=o.objectid||o.objectId;
            if(!/^[\w-]{12,100}$/.test(id||'')||o.download===false||o.download===0||o.allowDownload===false)continue;
            if(!out.includes(id))out.push(id);
          }
          (async()=>{let items=[];for(const id of out){
            const r=await fetch('/ananas/status/'+id+'?flag=normal');
            if(!r.ok)throw Error('暂时无法获取文件，HTTP '+r.status);
            const j=await r.json();
            if(j.status==='success')items.push({id,download:j.download||'',pdf:j.pdf||''});
          }window.__deskAssets={items}})().catch(e=>window.__deskAssets={error:e.message})})()";
        await r.ExecuteScriptAsync(source);
        for(int n=0;n<120;n++){
            await Task.Delay(160);
            string result=await r.ExecuteScriptAsync("window.__deskAssets");
            if(result!="null")return result;
        }
        throw new Exception("获取文件地址超时。");
    }
    static string Clean(string raw,int limit){
        var text=new string((raw??"").Select(c=>Path.GetInvalidFileNameChars().Contains(c)?'_':c).ToArray()).Trim(' ','.');
        if(text=="")text="未命名";
        if(Regex.IsMatch(text,@"^(con|prn|aux|nul|com\d|lpt\d)(\.|$)",RegexOptions.IgnoreCase))text="_"+text;
        return text.Substring(0,Math.Min(limit,text.Length)).TrimEnd('.',' ');
    }
    static string PdfStem(string name){
        return Clean(Path.GetFileNameWithoutExtension(Clean(name,160)),84);
    }
    bool HasWorkbook(Msg msg){
        var folder=Path.Combine(ExportRoot,Clean(msg.course,42),"作业");
        if(!Directory.Exists(folder))return false;
        var stem=PdfStem(msg.name);
        var shortStem=Regex.Replace(stem,@"[（(][^()（）]+[)）](?= · 作业合集$)","");
        var candidates=new[]{stem,shortStem,stem.Replace(" · 作业合集"," · 作业")};
        foreach(string path in Directory.EnumerateFiles(folder,"*.pdf")){
            string name=Path.GetFileNameWithoutExtension(path);
            if(candidates.Any(x=>x.Equals(name,StringComparison.OrdinalIgnoreCase)))return true;
        }
        return false;
    }
    string Destination(Msg msg,bool pdf){
        string folder=Path.Combine(ExportRoot,Clean(msg.course,42),Clean(msg.kind,20));
        Directory.CreateDirectory(folder);
        string filename=Clean(msg.name,160);
        string ext=pdf?".pdf":Path.GetExtension(filename);
        if(Regex.IsMatch(ext,@"^\.(exe|com|scr|pif|cmd|bat|ps1|vbs|msi|url|lnk|js|hta|reg|cpl)$",RegexOptions.IgnoreCase))
            throw new Exception("请在课程原页确认此文件类型。");
        if(ext.Length>14)ext="";
        string stem=Clean(Path.GetFileNameWithoutExtension(filename),84);
        string path=Path.Combine(folder,stem+ext);
        if(pdf&&msg.kind=="作业")return path;
        for(int n=2;File.Exists(path);n++)path=Path.Combine(folder,stem+" ("+n+")"+ext);
        return path;
    }
    async Task<WebView2> Hidden(){
        var view=new WebView2{Visible=false,Width=1050,Height=1450};
        Controls.Add(view);
        await view.EnsureCoreWebView2Async(env);
        view.CoreWebView2.Settings.IsWebMessageEnabled=false;
        view.CoreWebView2.Settings.IsScriptEnabled=false;
        view.CoreWebView2.NewWindowRequested+=(s,e)=>e.Handled=true;
        return view;
    }
    async Task<string> Print(Msg m){
        bool work=m.kind=="作业";
        if(work&&HasWorkbook(m))throw new Exception("作业已导出，请刷新列表查看。");
        string path=Destination(m,true);
        if(work&&File.Exists(path))throw new Exception("同名文件已存在，未重复保存。");
        using(var v=await Hidden()){
            var w=v.CoreWebView2;
            var ready=new TaskCompletionSource<bool>();
            w.NavigationCompleted+=(s,e)=>ready.TrySetResult(e.IsSuccess);
            w.NavigateToString("<!doctype html><html lang='zh-CN'><meta charset='utf-8'><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'; img-src https://*.chaoxing.com https://*.cldisk.com; style-src 'unsafe-inline'\"><body></body></html>");
            if(await Task.WhenAny(ready.Task,Task.Delay(8000))!=ready.Task || !await ready.Task)throw new Exception("无法初始化打印页。");
            if(await w.ExecuteScriptAsync("document.body.innerHTML="+json.Serialize(m.body)+";!!document.body.innerText.trim()")!="true")
                throw new Exception("无法生成 PDF 内容。");
            int total=Int32.Parse(await w.ExecuteScriptAsync("document.images.length"));
            int last=-1,stalled=0;
            for(int i=0;i<900 && total>0;i++){
                int count=Int32.Parse(await w.ExecuteScriptAsync("Array.from(document.images).filter(i=>i.complete).length"));
                if(count==total)break;
                stalled=count==last?stalled+1:0;
                if(stalled>=100)break;
                if(count!=last)ui.CoreWebView2.PostWebMessageAsJson("{\"event\":\"print\",\"loaded\":"+count+",\"total\":"+total+"}");
                last=count;
                await Task.Delay(350);
            }
            if(await w.ExecuteScriptAsync("Array.from(document.images).some(i=>i.complete&&!i.naturalWidth)")=="true"){
                await w.ExecuteScriptAsync("for(const i of Array.from(document.images))if(i.complete&&!i.naturalWidth){const src=i.src;i.removeAttribute('src');i.src=src}");
                await Task.Delay(500);
                for(int n=0;n<120 && await w.ExecuteScriptAsync("Array.from(document.images).every(i=>i.complete)")!="true";n++)await Task.Delay(300);
            }
            string missing=await w.ExecuteScriptAsync("Array.from(document.images).filter(i=>!i.complete||!i.naturalWidth).length");
            if(m.requireImages && missing!="0")throw new Exception("试卷有 "+missing+" 张图片未加载完整，本次没有生成 PDF。");
            if(missing!="0")await w.ExecuteScriptAsync("for(const i of Array.from(document.images))if(!i.naturalWidth)i.replaceWith('[图片未加载，请核对原页]')");
            var opt=env.CreatePrintSettings();
            opt.ShouldPrintBackgrounds=true;opt.ShouldPrintHeaderAndFooter=false;
            opt.PageWidth=8.2677;opt.PageHeight=11.6929;
            opt.MarginTop=.55;opt.MarginBottom=.55;opt.MarginLeft=.62;opt.MarginRight=.62;
            string temp=Path.Combine(Path.GetDirectoryName(path),".coursedesk-"+Guid.NewGuid().ToString("N")+".pdf");
            try{
                if(!await w.PrintToPdfAsync(temp,opt))throw new Exception("PDF 保存失败。");
                Verify(temp,path);
                if(work&&HasWorkbook(m))throw new Exception("作业已导出，未重复保存。");
                File.Move(temp,path);
            }finally{if(File.Exists(temp))File.Delete(temp);}
            return json.Serialize(new {path=path,missing=missing});
        }
    }
    static bool FileSite(string url){
        Uri u;
        return Valid(url)||(Uri.TryCreate(url,UriKind.Absolute,out u)&&u.Scheme=="https"&&u.IsDefaultPort&&u.UserInfo==""&&
            (u.Host.EndsWith(".cldisk.com")||u.Host.EndsWith(".chaoxing.com.cn")||u.Host.EndsWith(".chaoxing.cn")));
    }
    static void Verify(string path,string expected){
        var buffer=new byte[256];
        using(var stream=File.OpenRead(path)){
            int n=stream.Read(buffer,0,buffer.Length);
            var head=Encoding.ASCII.GetString(buffer,0,n).TrimStart();
            if(n==0||Regex.IsMatch(head,@"^<(?:!doctype html|html|head|script)|^\{""(?:error|status|result)""",RegexOptions.IgnoreCase))
                throw new Exception("平台返回了提示页，未保存文件。");
            string ext=Path.GetExtension(expected).ToLowerInvariant();
            if((ext==".pdf"&&!head.StartsWith("%PDF"))||(Regex.IsMatch(ext,@"^\.(pptx|xlsx|docx|zip)$")&&!head.StartsWith("PK")))
                throw new Exception("返回内容与文件格式不符。");
        }
    }
    async Task<string> Download(Msg m){
        if(!FileSite(m.url))throw new Exception("文件地址不可用，请打开原页。");
        string path=Destination(m,false);
        string temp=Path.Combine(Path.GetDirectoryName(path),Guid.NewGuid().ToString("N")+".part");
        try{
          using(var v=await Hidden()){
            var w=v.CoreWebView2;
            var finished=new TaskCompletionSource<bool>();
            bool context=Valid(m.body)&&Regex.IsMatch(new Uri(m.body).AbsolutePath,@"/(knowledge/cards|coursedata/stu-datalist)$");
            if(context){
                var ready=new TaskCompletionSource<bool>();
                EventHandler<CoreWebView2NavigationCompletedEventArgs> end=(s,e)=>ready.TrySetResult(e.IsSuccess);
                w.NavigationCompleted+=end;
                w.Navigate(m.body);
                if(await Task.WhenAny(ready.Task,Task.Delay(15000))!=ready.Task||!await ready.Task||!Valid(w.Source))throw new Exception("无法加载课件所在的页面。");
                w.NavigationCompleted-=end;
            }
            bool taken=false;
            CoreWebView2DownloadOperation op=null;
            w.NavigationStarting+=(s,e)=>{if(!FileSite(e.Uri)){e.Cancel=true;finished.TrySetException(new Exception("文件跳转到其他站点，请在原页下载。"));}};
            w.DownloadStarting+=(s,e)=>{
                if(taken||!FileSite(e.DownloadOperation.Uri)){e.Cancel=true;return;}
                taken=true;op=e.DownloadOperation;e.Handled=true;e.ResultFilePath=temp;
                Action check=delegate {
                    if(op.State==CoreWebView2DownloadState.Completed)finished.TrySetResult(true);
                    if(op.State==CoreWebView2DownloadState.Interrupted)finished.TrySetException(new Exception("文件下载中断。"));
                };
                op.StateChanged+=(a,b)=>check();check();
            };
            w.WebResourceResponseReceived+=async (s,e)=>{
                if(taken||e.Response.StatusCode!=200||!FileSite(e.Request.Uri))return;
                string mime=e.Response.Headers.GetHeader("Content-Type")??"";
                if(!Regex.IsMatch(mime,@"^(application/pdf|image/|text/plain)",RegexOptions.IgnoreCase)||
                    (e.Response.Headers.GetHeader("Content-Disposition")??"").ToLowerInvariant().Contains("attachment"))return;
                taken=true;
                try {
                    using(var stream=await e.Response.GetContentAsync())
                    using(var f=new FileStream(temp,FileMode.CreateNew,FileAccess.Write))await stream.CopyToAsync(f);
                    finished.TrySetResult(true);
                }catch{finished.TrySetException(new Exception("无法保存浏览器中的文件。"));}
            };
            w.NavigationCompleted+=async delegate {
                // Large attachments may enter DownloadStarting after the navigation has completed.
                await Task.Delay(12000);
                if(!taken)finished.TrySetException(new Exception("没有收到文件，请在课程原页确认下载权限。"));
            };
            if(context)await w.ExecuteScriptAsync("location.assign("+json.Serialize(m.url)+")");
            else w.Navigate(m.url);
            if(await Task.WhenAny(finished.Task,Task.Delay(180000))!=finished.Task){
                if(op!=null)op.Cancel();
                throw new Exception("下载超时。");
            }
            await finished.Task;
            Verify(temp,path);
            File.Move(temp,path);
            return json.Serialize(new {path=path,missing=0});
          }
        }finally{try{if(File.Exists(temp))File.Delete(temp);}catch(IOException){}}
    }
}
