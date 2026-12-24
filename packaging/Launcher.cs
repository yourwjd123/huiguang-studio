// Windows x64, .NET Framework 4.5+ (included with Windows 10 and 11).
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Studio
{
    private const string Title = "绘光 · 图片工作台";
    internal static readonly string Root = Path.Combine(
        Environment.GetEnvironmentVariable("LOCALAPPDATA") ??
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Huiguang-Studio");
    private static readonly string Runtime = Path.Combine(Root, "runtime", BuildInfo.Node);
    private static readonly string Node = Path.Combine(Runtime, "node.exe");
    private static readonly string License = Path.Combine(Runtime, "LICENSE");
    private static readonly string App = Path.Combine(Root, "app", BuildInfo.Version, "studio.mjs");

    private static Stream Resource(string name)
    {
        return Assembly.GetExecutingAssembly().GetManifestResourceStream(name);
    }

    private static bool Verified(Stream stream, string expected)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "").Equals(
                expected, StringComparison.OrdinalIgnoreCase);
    }

    private static bool Verified(string file, string expected)
    {
        if (!File.Exists(file)) return false;
        using (var stream = File.OpenRead(file)) return Verified(stream, expected);
    }

    private static bool Ready()
    {
        return Verified(Node, BuildInfo.NodeHash) && Verified(License, BuildInfo.LicenseHash);
    }

    // Write to a sibling first. An interrupted install leaves no partial
    // executable at the path used to start the application.
    private static void Install(Stream input, string target, string hash)
    {
        string temp = target + "." + Guid.NewGuid().ToString("N") + ".tmp";
        Directory.CreateDirectory(Path.GetDirectoryName(target));
        try
        {
            using (var output = new FileStream(temp, FileMode.CreateNew, FileAccess.Write))
                input.CopyTo(output);
            if (!Verified(temp, hash)) throw new InvalidDataException("文件校验未通过，请重新下载。");
            if (File.Exists(target)) File.Replace(temp, target, null);
            else File.Move(temp, target);
        }
        finally { File.Delete(temp); }
    }

    private static void Download(Stream output, IProgress<int> progress, CancellationToken cancel)
    {
        ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
        var request = (HttpWebRequest)WebRequest.Create(BuildInfo.Url);
        request.AllowAutoRedirect = false;
        request.Timeout = request.ReadWriteTimeout = 45000;
        using (cancel.Register(request.Abort))
        using (var response = (HttpWebResponse)request.GetResponse())
        using (var source = response.GetResponseStream())
        {
            if (response.StatusCode != HttpStatusCode.OK)
                throw new WebException("无法从 nodejs.org 下载运行环境。");
            byte[] buffer = new byte[81920];
            int bytes, last = 0;
            while ((bytes = source.Read(buffer, 0, buffer.Length)) > 0)
            {
                cancel.ThrowIfCancellationRequested();
                if (output.Length + bytes > BuildInfo.ZipBytes)
                    throw new InvalidDataException("下载内容与预期不符。");
                output.Write(buffer, 0, bytes);
                int percent = (int)(output.Length * 100 / BuildInfo.ZipBytes);
                if (progress != null && percent != last) progress.Report(percent);
                last = percent;
            }
        }
    }

    internal static void Prepare(IProgress<int> progress, CancellationToken cancel, bool offline)
    {
        Directory.CreateDirectory(Root);
        using (var gate = new Mutex(false, @"Local\HuiguangStudioSetup"))
        {
            try
            {
                while (!gate.WaitOne(250)) cancel.ThrowIfCancellationRequested();
            }
            catch (AbandonedMutexException) { /* The previous setup was interrupted. */ }
            try
            {
                cancel.ThrowIfCancellationRequested();
                if (!Ready())
                {
                    using (var embedded = Resource("NodeArchive"))
                    {
                        if (embedded == null && offline) throw new IOException("尚未配置本地运行环境。");
                        using (var zip = embedded ?? new FileStream(
                            Path.Combine(Root, Guid.NewGuid().ToString("N") + ".zip"),
                            FileMode.CreateNew, FileAccess.ReadWrite, FileShare.None, 81920, FileOptions.DeleteOnClose))
                        {
                            if (embedded == null) Download(zip, progress, cancel);
                            zip.Position = 0;
                            if (zip.Length != BuildInfo.ZipBytes || !Verified(zip, BuildInfo.ZipHash))
                                throw new InvalidDataException("运行环境校验未通过，请检查网络后重试。");
                            zip.Position = 0;
                            using (var archive = new ZipArchive(zip, ZipArchiveMode.Read, true))
                            {
                                cancel.ThrowIfCancellationRequested();
                                using (var input = archive.GetEntry(BuildInfo.Node + "/LICENSE").Open())
                                    Install(input, License, BuildInfo.LicenseHash);
                                using (var input = archive.GetEntry(BuildInfo.Node + "/node.exe").Open())
                                    Install(input, Node, BuildInfo.NodeHash);
                            }
                        }
                    }
                }
                cancel.ThrowIfCancellationRequested();
                if (!Verified(App, BuildInfo.AppHash))
                    using (var input = new GZipStream(Resource("StudioApp"), CompressionMode.Decompress))
                        Install(input, App, BuildInfo.AppHash);
            }
            finally { gate.ReleaseMutex(); }
        }
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool AttachConsole(uint processId);
    [DllImport("kernel32.dll")]
    private static extern bool FreeConsole();
    [DllImport("kernel32.dll")]
    private static extern IntPtr GetConsoleWindow();
    [DllImport("kernel32.dll")]
    private static extern uint GetConsoleProcessList([Out] uint[] ids, uint count);
    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr window);
    [DllImport("user32.dll")]
    private static extern bool ShowWindow(IntPtr window, int command);

    // Only touch a console owned by this child. Never hide a user's terminal.
    private static bool CheckServerWindow(Process server)
    {
        if (!AttachConsole((uint)server.Id)) return Marshal.GetLastWin32Error() == 6; // no console
        try
        {
            IntPtr window = GetConsoleWindow();
            if (window == IntPtr.Zero || !IsWindowVisible(window)) return true;
            uint[] ids = new uint[2];
            if (GetConsoleProcessList(ids, 2) != 2 || Array.IndexOf(ids, (uint)server.Id) < 0)
                return false;
            ShowWindow(window, 0); // SW_HIDE
            return !IsWindowVisible(window);
        }
        finally { FreeConsole(); }
    }

    private static int Run(bool noOpen)
    {
        var start = new ProcessStartInfo(Node, "--use-env-proxy \"" + App + "\"") {
            WorkingDirectory = Root, UseShellExecute = false, CreateNoWindow = true,
            WindowStyle = ProcessWindowStyle.Hidden, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true
        };
        start.EnvironmentVariables["HUIGUANG_LAUNCHER"] = Application.ExecutablePath;
        start.EnvironmentVariables["HUIGUANG_NO_OPEN"] = noOpen ? "1" : "0";
        start.EnvironmentVariables.Remove("NODE_OPTIONS");
        start.EnvironmentVariables.Remove("NODE_PATH");
        using (var server = Process.Start(start))
        {
            server.StandardInput.AutoFlush = true;
            server.BeginErrorReadLine();
            string line;
            while ((line = server.StandardOutput.ReadLine()) != null)
            {
                if (line == "HG-DONE") { server.StandardInput.Close(); continue; }
                if (line.StartsWith("HG-VAULT ", StringComparison.Ordinal))
                {
                    server.StandardInput.WriteLine(Vault.Handle(line, noOpen));
                    continue;
                }
                if (!Regex.IsMatch(line, @"^OPEN http://127\.0\.0\.1:[0-9]{1,5}/$")) continue;
                bool hidden = CheckServerWindow(server);
                if (noOpen)
                {
                    if (!hidden)
                    {
                        server.Kill();
                        throw new IOException("后台服务窗口检查失败。");
                    }
                    continue;
                }
                string url = line.Substring(5);
                try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
                catch (System.ComponentModel.Win32Exception)
                {
                    MessageBox.Show("无法打开默认浏览器，请手动访问 " + url, Title);
                }
            }
            server.WaitForExit();
            if (server.ExitCode != 0)
                throw new IOException("工作台启动失败，请检查本机端口和安全软件后重试。");
            return 0;
        }
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool noOpen = Array.IndexOf(args, "--no-open") >= 0;
        bool offline = Array.IndexOf(args, "--offline") >= 0;
        try
        {
            if (Array.IndexOf(args, "--choose-folder") >= 0)
            {
                Application.EnableVisualStyles();
                using (var dialog = new FolderBrowserDialog())
                {
                    dialog.Description = "绘光 · 请选择专用的本地文件夹";
                    if (dialog.ShowDialog() == DialogResult.OK)
                    {
                        var path = System.Text.Encoding.UTF8.GetBytes(dialog.SelectedPath);
                        var encoded = System.Text.Encoding.ASCII.GetBytes(Convert.ToBase64String(path));
                        using (var output = Console.OpenStandardOutput()) output.Write(encoded, 0, encoded.Length);
                    }
                }
                return 0;
            }
            if (Array.IndexOf(args, "--version") >= 0)
            {
                MessageBox.Show("Huiguang Studio " + BuildInfo.Version + " (Windows x64)", Title);
                return 0;
            }
            if (Array.IndexOf(args, "--license") >= 0)
            {
                if (!Verified(License, BuildInfo.LicenseHash)) throw new IOException("请先启动绘光完成首次配置。");
                Process.Start(Path.Combine(Environment.SystemDirectory, "notepad.exe"), "\"" + License + "\"");
                return 0;
            }
            bool ready = Ready();
            if (ready && Verified(App, BuildInfo.AppHash)) return Run(noOpen);
            bool lite;
            using (var archive = Resource("NodeArchive")) lite = archive == null;
            if (lite && !offline && !ready)
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var setup = new SetupWindow(noOpen))
                {
                    if (setup.ShowDialog() != DialogResult.OK) return noOpen ? 1 : 0;
                }
            }
            else Prepare(null, CancellationToken.None, offline);
            return Run(noOpen);
        }
        catch (Exception error)
        {
            if (noOpen) Console.Error.WriteLine(error.Message);
            else MessageBox.Show(error.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return 1;
        }
    }
}

internal sealed class SetupWindow : Form
{
    private readonly Label status = new Label();
    private readonly ProgressBar bar = new ProgressBar();
    private readonly Button start = new Button();
    private readonly Button cancel = new Button();
    private readonly bool unattended;
    private CancellationTokenSource pending;

    public SetupWindow(bool noOpen)
    {
        unattended = noOpen;
        Text = "绘光 · 轻量版";
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Microsoft YaHei UI", 10);
        BackColor = Color.White;
        ForeColor = Color.FromArgb(32, 33, 37);
        AutoScaleDimensions = new SizeF(96, 96);
        AutoScaleMode = AutoScaleMode.Dpi;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        ClientSize = new Size(456, 282);
        Controls.Add(new PictureBox {
            Image = Icon.ToBitmap(), SizeMode = PictureBoxSizeMode.Zoom,
            Bounds = new Rectangle(28, 27, 38, 38)
        });
        Controls.Add(new Label {
            Text = "绘光", Font = new Font(Font.FontFamily, 17, FontStyle.Bold),
            Bounds = new Rectangle(75, 27, 72, 40)
        });
        Controls.Add(new Label {
            Text = "轻量版   ·   v" + BuildInfo.Version, ForeColor = Color.DimGray,
            Bounds = new Rectangle(143, 36, 235, 25)
        });
        status.Bounds = new Rectangle(30, 86, 396, 71);
        status.Text = "首次使用将从 nodejs.org 下载约 40 MB 的运行环境，\r\n自动校验并配置到当前用户目录。\r\n完成后将打开工作台，以后双击即可使用。";
        bar.Bounds = new Rectangle(32, 164, 392, 8);
        bar.Visible = false;
        Controls.Add(status);
        Controls.Add(bar);
        cancel.Text = "取消";
        cancel.Bounds = new Rectangle(194, 210, 102, 40);
        cancel.FlatStyle = FlatStyle.Flat;
        cancel.FlatAppearance.BorderColor = Color.Gainsboro;
        cancel.Click += delegate { Close(); };
        start.Text = "开始";
        start.Bounds = new Rectangle(308, 210, 116, 40);
        start.FlatStyle = FlatStyle.Flat;
        start.FlatAppearance.BorderSize = 0;
        start.BackColor = Color.FromArgb(219, 65, 36);
        start.ForeColor = Color.White;
        start.Click += BeginSetup;
        Controls.Add(cancel);
        Controls.Add(start);
        AcceptButton = start;
        CancelButton = cancel;
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (pending == null) return;
            e.Cancel = true;
            cancel.Enabled = false;
            pending.Cancel();
        };
        if (unattended) Shown += delegate { start.PerformClick(); };
    }

    private async void BeginSetup(object sender, EventArgs e)
    {
        start.Enabled = false;
        start.Text = "配置中";
        bar.Visible = true;
        bar.Value = 0;
        status.Text = "正在连接 nodejs.org…";
        var progress = new Progress<int>(delegate(int percent) {
            bar.Value = percent;
            status.Text = percent == 100 ? "下载完成，正在校验并配置运行环境…" :
                "正在下载运行环境   " + percent + "%\r\n配置完成后会自动打开工作台。";
        });
        pending = new CancellationTokenSource();
        var token = pending.Token;
        bool success = false;
        try
        {
            await Task.Run(() => Studio.Prepare(progress, token, false));
            success = true;
        }
        catch (Exception error)
        {
            if (unattended) Console.Error.WriteLine(error.Message);
            status.Text = error is WebException ?
                "下载失败，请检查网络连接和 nodejs.org 的访问权限，然后重试。" : error.Message;
            start.Text = "重试";
            start.Enabled = true;
            bar.Visible = false;
        }
        finally
        {
            pending.Dispose();
            pending = null;
        }
        if (token.IsCancellationRequested) DialogResult = DialogResult.Cancel;
        else if (success) DialogResult = DialogResult.OK;
        else if (unattended) DialogResult = DialogResult.Abort;
    }
}
