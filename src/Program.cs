using System;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class Desk : Form {
    const string Home = "https://i.chaoxing.com/base";
    readonly WebView2 ui = new WebView2 { Dock=DockStyle.Fill };
    readonly WebView2 reader = new WebView2 { Width=1, Height=1, Visible=false };
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength=96000000 };
    CoreWebView2Environment env;
    Form site;
    WebView2 browser;
    readonly System.Collections.Generic.Queue<CoreWebView2> readers=new System.Collections.Generic.Queue<CoreWebView2>();
    readonly System.Threading.SemaphoreSlim slots=new System.Threading.SemaphoreSlim(3);
    void ConfigureReader(CoreWebView2 r){
        r.Profile.IsPasswordAutosaveEnabled=false;
        r.Profile.IsGeneralAutofillEnabled=false;
        r.Settings.IsScriptEnabled=false;
        r.Settings.IsWebMessageEnabled=false;
        r.Settings.AreDefaultScriptDialogsEnabled=false;
        r.NewWindowRequested+=(s,e)=>e.Handled=true;
        r.DownloadStarting+=(s,e)=>e.Cancel=true;
        r.NavigationStarting+=(s,e)=>{if(!Valid(e.Uri))e.Cancel=true;};
        r.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
        r.WebResourceRequested+=(s,e)=>{
            if(e.Request.Method!="GET" || (e.ResourceContext!=CoreWebView2WebResourceContext.Document && !new Uri(e.Request.Uri).AbsolutePath.StartsWith("/ananas/status/")) || !Valid(e.Request.Uri))
                e.Response=env.CreateWebResourceResponse(null,403,"Forbidden","");
            else Intercept(e);
        };
        readers.Enqueue(r);
    }
    string profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CourseDesk","WebView");
    readonly float scale;
    [System.Runtime.InteropServices.DllImport("user32.dll")]
    static extern bool SetProcessDPIAware();
    [STAThread] static void Main() {
        SetProcessDPIAware();
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new Desk());
    }
    static string Asset(string key) {
        using(var r=new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream(key), Encoding.UTF8)) return r.ReadToEnd();
    }
    Desk() {
        Text="课簿 2.4  ·  学习通课程助手";
        StartPosition=FormStartPosition.CenterScreen;
        using(var g=Graphics.FromHwnd(IntPtr.Zero))scale=Math.Max(1f,g.DpiX/96f);
        var bounds=Screen.PrimaryScreen.WorkingArea;
        Size=new Size(Math.Min((int)(1190*scale),bounds.Width-48),Math.Min((int)(820*scale),bounds.Height-50));
        MinimumSize=new Size(Math.Min(950,bounds.Width-48),Math.Min(605,bounds.Height-50));
        Controls.Add(ui); Controls.Add(reader);
        Shown+=async delegate {
            try {
                ConfigureTest();
                env=await CoreWebView2Environment.CreateAsync(null,profile);
                await ui.EnsureCoreWebView2Async(env);
                Resize+=delegate {Fit();};
                Fit();
                await reader.EnsureCoreWebView2Async(env);
                ConfigureReader(reader.CoreWebView2);
                for(int i=1;i<3;i++){
                    var extra=await Hidden();
                    ConfigureReader(extra.CoreWebView2);
                }
                var main=ui.CoreWebView2;
                main.NavigationStarting+=(s,e)=>{if(e.Uri!="about:blank" && !e.Uri.StartsWith("data:text/html")) e.Cancel=true;};
                main.NewWindowRequested+=(s,e)=>e.Handled=true;
                main.WebMessageReceived+=Receive;
                StartCheck();
                main.NavigateToString(Asset("index").Replace("/*STYLE*/",Asset("style")).Replace("/*APP*/",Asset("app")));
            } catch(Exception ex) {
                MessageBox.Show("无法启动课簿，请检查 WebView2 运行时和程序目录中的 DLL。\n"+ex.Message,Text);
                Close();
            }
        };
    }
    void Fit() {
        if(WindowState!=FormWindowState.Minimized && ui.CoreWebView2!=null)
            ui.ZoomFactor=Math.Min(1,Math.Max(.60,Math.Min(ClientSize.Width/1100.0,ClientSize.Height/735.0)/scale));
    }
    partial void ConfigureTest();
    partial void Intercept(CoreWebView2WebResourceRequestedEventArgs e);
    partial void StartCheck();
    static bool Valid(string address) {
        Uri u;
        return Uri.TryCreate(address,UriKind.Absolute,out u) && u.Scheme=="https" && u.IsDefaultPort &&
            u.UserInfo=="" && (u.Host=="chaoxing.com" || u.Host.EndsWith(".chaoxing.com",StringComparison.OrdinalIgnoreCase));
    }
    async Task<string> Read(string url,string kind){
        await slots.WaitAsync();
        var r=readers.Dequeue();
        try{return await ReadPage(r,url,kind,0);}
        finally{readers.Enqueue(r);slots.Release();}
    }
    async Task<string> ReadPage(CoreWebView2 r,string url,string kind,int redirects){
        if(!Valid(url))throw new Exception("无法识别超星页面地址。");
        var done=new TaskCompletionSource<CoreWebView2NavigationCompletedEventArgs>();
        ulong nav=0;
        string upgraded=null;
        EventHandler<CoreWebView2NavigationStartingEventArgs> start=(s,e)=>{
            if(nav==0)nav=e.NavigationId;
            Uri target;
            if(nav==e.NavigationId && e.IsRedirected && Uri.TryCreate(e.Uri,UriKind.Absolute,out target)
                && target.Scheme=="http" && target.IsDefaultPort && target.Host.EndsWith(".chaoxing.com")){
                upgraded=new UriBuilder(target){Scheme="https",Port=-1}.ToString();
                e.Cancel=true;
            }
        };
        EventHandler<CoreWebView2NavigationCompletedEventArgs> end=(s,e)=>{if(e.NavigationId==nav)done.TrySetResult(e);};

        r.NavigationStarting+=start;
        r.NavigationCompleted+=end;
        try {
            r.Navigate(url);
            if(await Task.WhenAny(done.Task,Task.Delay(22000))!=done.Task) {
                r.Stop(); throw new Exception("页面加载超时，请稍后重试。");
            }
            var result=await done.Task;
            if(upgraded!=null && redirects<4){
                r.NavigationStarting-=start;r.NavigationCompleted-=end;
                return await ReadPage(r,upgraded,kind,redirects+1);
            }
            if(!result.IsSuccess || !Valid(r.Source)) throw new Exception("超星页面加载失败，请检查网络或重新登录。");
            if(new Uri(r.Source).Host.StartsWith("passport") || result.HttpStatusCode==401)
                throw new Exception("请先登录学习通，再读取课程。");
            if(result.HttpStatusCode==403)throw new Exception("该栏目未开放或当前没有访问权限。");
            if(result.HttpStatusCode==429)throw new Exception("平台限制访问，请稍后再试。");
            if(result.HttpStatusCode>=400) throw new Exception("平台返回 HTTP "+result.HttpStatusCode+"。");
            if(kind=="asset")return await AssetLinks(r,url);
            string value=await r.ExecuteScriptAsync("("+Asset("extract")+")("+json.Serialize(kind)+")");
            if(string.IsNullOrEmpty(value) || value=="null") throw new Exception("页面结构暂不支持，请打开原页查看。");
            return value;
        } finally {
            r.NavigationStarting-=start;
            r.NavigationCompleted-=end;

        }
    }
    async Task<string> Open(string url,bool details=false) {
        if(!Valid(url)) throw new Exception("只支持在此窗口打开超星页面。");
        if(site!=null && !site.IsDisposed)site.Close();
        var captured=new TaskCompletionSource<string>();
        if(site==null || site.IsDisposed) {
            site=new Form { Text="学习通", Width=Width, Height=Height, StartPosition=FormStartPosition.CenterScreen };
            browser=new WebView2 { Dock=DockStyle.Fill };
            var bar=new FlowLayoutPanel {Dock=DockStyle.Top,Height=44,Padding=new Padding(5),BackColor=Color.White};
            var back=new Button {Text="返回",Height=30};
            var reload=new Button {Text="刷新",Height=30};
            var close=new Button {Text="返回课簿",Height=30,Width=105};
            var address=new Label {AutoSize=true,Padding=new Padding(12,7,0,0)};
            var capture=new Button {Text="读取本页作业",Width=150,Height=30,Visible=details};
            bar.Controls.AddRange(new Control[]{back,reload,close,capture,address});
            site.Controls.Add(browser); site.Controls.Add(bar);
            back.Click+=delegate {if(browser.CanGoBack) browser.GoBack();};
            reload.Click+=delegate {browser.Reload();};
            close.Click+=delegate {site.Close();};
            site.FormClosed+=delegate {captured.TrySetResult("null");};
            site.Show(this);
            await browser.EnsureCoreWebView2Async(env);
            browser.ZoomFactor=ui.ZoomFactor;
            var web=browser.CoreWebView2;
            if(url==Home)web.NavigationCompleted+=async delegate {
                if(web==null || browser.IsDisposed || !Valid(web.Source))return;
                var current=new Uri(web.Source);
                if(current.Host=="i.chaoxing.com" && current.AbsolutePath.StartsWith("/base")){
                    try{await Remember();if(!IsDisposed)ui.CoreWebView2.PostWebMessageAsJson("{\"event\":\"login\"}");}catch{}
                }
            };
            var opened=site;
            capture.Click+=async delegate {
                capture.Enabled=false;
                try {
                    var original=new Uri(url);
                    var current=new Uri(web.Source);
                    string key=System.Web.HttpUtility.ParseQueryString(original.Query)["workId"];
                    string now=System.Web.HttpUtility.ParseQueryString(current.Query)["workId"];
                    if(!Valid(web.Source) || !current.AbsolutePath.Contains("/work/") ||
                       (current!=original && (String.IsNullOrEmpty(key) || key!=now)))
                        throw new Exception("请先回到刚才打开的那份作业。");
                    string value=await web.ExecuteScriptAsync("("+Asset("extract")+")('detail')");
                    if(value=="null" || current!=new Uri(web.Source))
                        throw new Exception("页面尚未加载完成，请稍后重试。");
                    captured.TrySetResult(value);
                    opened.Close();
                } catch(Exception ex) {
                    if(!opened.IsDisposed){capture.Enabled=true;MessageBox.Show(opened,ex.Message,"读取作业");}
                }
            };
            web.Settings.IsWebMessageEnabled=false;
            web.SourceChanged+=delegate {address.Text=new Uri(web.Source).GetLeftPart(UriPartial.Authority);};
            web.NewWindowRequested+=(s,e)=>{
                e.Handled=true;
                if(Valid(e.Uri)) BeginInvoke(new Action(()=>web.Navigate(e.Uri)));
            };
            web.NavigationStarting+=(s,e)=>{
                Uri u;
                if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out u)) { e.Cancel=true; return; }
                if(u.Scheme=="http" && u.Host.EndsWith(".chaoxing.com")) {
                    e.Cancel=true;
                    string secure=new UriBuilder(u){Scheme="https",Port=-1}.ToString();
                    BeginInvoke(new Action(()=>web.Navigate(secure)));
                } else if(u.Scheme!="https" && e.Uri!="about:blank") e.Cancel=true;
            };
        }
        if(site.WindowState==FormWindowState.Minimized) site.WindowState=FormWindowState.Normal;
        site.Activate();
        browser.CoreWebView2.Navigate(url);
        return details?await captured.Task:"true";
    }
    public sealed class Msg {
        public int id {get;set;}
        public string op {get;set;}
        public string url {get;set;}
        public string kind {get;set;}
        public string body {get;set;}
        public string name {get;set;}
        public string course {get;set;}
        public bool requireImages {get;set;}
    }
    async void Receive(object sender,CoreWebView2WebMessageReceivedEventArgs e) {
        if(e.Source!="about:blank") return;
        Msg msg=json.Deserialize<Msg>(e.WebMessageAsJson);
        await Task.Yield();
        string value="true",error=null;
        try {
            switch(msg.op) {
                case "read": value=await Read(msg.url,msg.kind); break;
                case "open": value=await Open(msg.url??Home,msg.kind=="detail"); break;
                case "clear":
                    if(site!=null && !site.IsDisposed)site.Close();
                    if(File.Exists(CachePath))File.Delete(CachePath);
                    await reader.CoreWebView2.Profile.ClearBrowsingDataAsync(); break;
                case "cache": value=Snapshots(msg);break;
                case "remember": await Remember();break;
                case "workExports": value=json.Serialize(HasWorkbook(msg));break;
                case "pdf": value=await Print(msg);break;
                case "download": value=await Download(msg);break;
                case "directory":
                    Directory.CreateDirectory(ExportRoot);
                    System.Diagnostics.Process.Start("explorer.exe","\""+ExportRoot+"\"");break;
                default: throw new Exception("未知操作。");
            }
        } catch(Exception ex) {error=ex.Message;}
        if(!IsDisposed && ui.CoreWebView2!=null)
            ui.CoreWebView2.PostWebMessageAsJson("{\"id\":"+msg.id+",\"error\":"+json.Serialize(error)+",\"value\":"+value+"}");
    }
}
