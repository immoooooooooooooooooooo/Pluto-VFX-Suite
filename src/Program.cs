using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;

namespace PlutoVfxSuite
{
    public class AppController
    {
        private readonly Window win;
        private readonly string coreDir;
        private readonly string appDir;
        private Process activeProcess;
        private bool isRunning = false;
        private string lastOutputPath = "";

        // Sidebar
        private RadioButton navKeying, navShadow, navContactAo, navNormalDepth;
        private Ellipse dotNode, dotFfmpeg, dotLocalAi;
        private TextBlock txtNodeStatus, txtFfmpegStatus, txtLocalAiStatus;
        private Button btnOpenGuide;
        private string localEngineDir = "";

        // Pages
        private StackPanel pageKeying, pageShadow, pageContactAo, pageNormalDepth;

        // Page 1: Keying
        private Border dropKeyMov;
        private TextBox txtKeyInput, txtKeyFps;
        private RadioButton rbKeyQa, rbKeyExport;
        private CheckBox chkKeyPreviewMp4;
        private Button btnKeyBrowse, btnKeyRun, btnKeyReset, btnFpsOrig, btnFps25, btnFps30;

        // Page 2: Shadow
        private TextBox txtShdInput, txtShdOut, txtShdOnly;
        private Button btnShdInBrowse, btnShdOutBrowse, btnShdRun, btnShdReset, btnShdResetParams, btnShdNextFrame;
        private Slider sldHorizon, sldAzimuth, sldElevation, sldSoftness, sldStrength;
        private TextBlock valHorizon, valAzimuth, valElevation, valSoftness, valStrength, txtShdPrevInfo;
        private Image imgShdPreview;

        // Live 3D Shadow Preview buffers (180 x 284)
        private const int PW = 180;
        private const int PH = 284;
        private WriteableBitmap shdPreviewBmp;
        private byte[] prevFgBgra = new byte[PW * PH * 4];
        private float[] prevAlpha = new float[PW * PH];
        private float[] shdRaw = new float[PW * PH];
        private float[] shdTmp = new float[PW * PH];
        private byte[] prevOutBgra = new byte[PW * PH * 4];
        private double prevFootU = PW * 0.5;
        private double prevFootV = PH * 0.84;
        private List<string> shdPngList = new List<string>();
        private int shdPngIdx = 0;

        // Page 3: Contact AO
        private RadioButton rbAo3d, rbAo2d;
        private StackPanel cardAo3d, cardAo2d;
        private TextBox txtAoFg, txtAoDepth, txtAo2dInput;
        private Button btnAoFgBrowse, btnAoDepFile, btnAoDepDir, btnAo2dFile, btnAo2dDir, btnAoRun, btnAoBatch, btnAoReset, btnAoNextFrame, btnAoViewMode;
        private Slider sldAoPrevStrength, sldAoPrevRadius;
        private TextBlock valAoPrevStrength, valAoPrevRadius, txtAoPrevInfo;
        private Image imgAoPreview;
        private WriteableBitmap aoPreviewBmp;
        private byte[] aoFgBgra = new byte[PW * PH * 4];
        private float[] aoAlpha = new float[PW * PH];
        private float[] aoMask = new float[PW * PH];
        private float[] aoMaskWide = new float[PW * PH];
        private float[] aoTmp = new float[PW * PH];
        private byte[] aoOutBgra = new byte[PW * PH * 4];
        private double aoFootV = PH * 0.84;
        private int aoFgMinY = (int)(PH * 0.25);
        private bool aoPurePassView = false;
        private List<string> aoPngList = new List<string>();
        private int aoPngIdx = 0;

        // Page 4: Normal & Depth
        private RadioButton rbNdLocal, rbNdExtract, rbNdEnhance;
        private StackPanel cardNdLocal, cardNdExtract, cardNdEnhance;
        private Ellipse dotLocalCard;
        private TextBlock txtLocalEngineInfo;
        private TextBox txtLocalIn, txtLocalOut, txtLocalNormRes, txtLocalDepRes, txtLocalFps, txtLocalMaxLen;
        private Button btnLocalEngineBrowse, btnLocalInFile, btnLocalInDir, btnLocalOutBrowse, btnLocalFps0, btnLocalFps25, btnLocalFps30, btnLocalRun, btnLocalTest16, btnLocalReset;
        private RadioButton rbLocalBoth, rbLocalNorm, rbLocalDep, rbOffloadModel, rbOffloadSeq, rbOffloadNone;
        private CheckBox chkLocalOverwrite;
        private TextBox txtNdInDir, txtNdOutDir, txtNdOnly, txtEnhNormal, txtEnhFg;
        private Button btnNdInBrowse, btnNdOutBrowse, btnNdRunApi, btnNdLocalMp4, btnNdOpenCfg, btnNdResetA;
        private Button btnEnhNormBrowse, btnEnhFgBrowse, btnEnhRun, btnNdResetB;
        private Slider sldEnhSharpen, sldEnhBump, sldEnhLogo;
        private TextBlock valEnhSharpen, valEnhBump, valEnhLogo;
        private Button btnNdNextFrame;
        private RadioButton rbNdViewNormal, rbNdViewDepth, rbNdViewSplit, rbNdViewRelight;
        private TextBlock txtNdPrevInfo;
        private Image imgNdPreview;

        // Live Normal & Depth Preview buffers (PW x PH)
        private WriteableBitmap ndPreviewBmp;
        private float[] ndNormX = new float[PW * PH];
        private float[] ndNormY = new float[PW * PH];
        private float[] ndNormZ = new float[PW * PH];
        private float[] ndDepth = new float[PW * PH];
        private float[] ndFgLuma = new float[PW * PH];
        private float[] ndFgAlpha = new float[PW * PH];
        private byte[] ndFgBgra = new byte[PW * PH * 4];
        private float[] ndEnhX = new float[PW * PH];
        private float[] ndEnhY = new float[PW * PH];
        private float[] ndEnhZ = new float[PW * PH];
        private float[] ndBx = new float[PW * PH];
        private float[] ndBy = new float[PW * PH];
        private float[] ndFine = new float[PW * PH];
        private float[] ndBroad = new float[PW * PH];
        private float[] ndErode = new float[PW * PH];
        private float[] ndTmp = new float[PW * PH];
        private byte[] ndOutBgra = new byte[PW * PH * 4];
        private int ndLoadGen = 0;
        private int ndFrameStep = 0;
        private bool ndHasRealNormal = false;
        private bool ndHasRealDepth = false;

        // Console
        private Border statusPill;
        private TextBlock txtRunState;
        private ProgressBar prgBar;
        private Button btnStop, btnOpenOut, btnClearLog;
        private TextBox txtLog;

        [STAThread]
        public static void Main()
        {
            Application app = new Application();
            app.ShutdownMode = ShutdownMode.OnMainWindowClose;
            AppController controller = new AppController();
            app.Run(controller.win);
        }

        public AppController()
        {
            appDir = AppDomain.CurrentDomain.BaseDirectory;
            coreDir = System.IO.Path.Combine(appDir, "core");
            if (!Directory.Exists(coreDir)) coreDir = appDir;

            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("MainWindow.xaml"))
            {
                if (s == null) throw new Exception("Embedded resource MainWindow.xaml not found.");
                win = (Window)XamlReader.Load(s);
            }

            BindControls();
            WireEvents();
            win.Loaded += (s, e) => CheckEnvironmentAsync();
        }

        private T Find<T>(string name) where T : class
        {
            return (T)win.FindName(name);
        }

        private void BindControls()
        {
            navKeying = Find<RadioButton>("NavKeying");
            navShadow = Find<RadioButton>("NavShadow");
            navContactAo = Find<RadioButton>("NavContactAo");
            navNormalDepth = Find<RadioButton>("NavNormalDepth");
            dotNode = Find<Ellipse>("DotNode");
            dotFfmpeg = Find<Ellipse>("DotFfmpeg");
            dotLocalAi = Find<Ellipse>("DotLocalAi");
            txtNodeStatus = Find<TextBlock>("TxtNodeStatus");
            txtFfmpegStatus = Find<TextBlock>("TxtFfmpegStatus");
            txtLocalAiStatus = Find<TextBlock>("TxtLocalAiStatus");
            btnOpenGuide = Find<Button>("BtnOpenGuide");

            pageKeying = Find<StackPanel>("PageKeying");
            pageShadow = Find<StackPanel>("PageShadow");
            pageContactAo = Find<StackPanel>("PageContactAo");
            pageNormalDepth = Find<StackPanel>("PageNormalDepth");

            dropKeyMov = Find<Border>("DropKeyMov");
            txtKeyInput = Find<TextBox>("TxtKeyInput");
            txtKeyFps = Find<TextBox>("TxtKeyFps");
            rbKeyQa = Find<RadioButton>("RbKeyQa");
            rbKeyExport = Find<RadioButton>("RbKeyExport");
            chkKeyPreviewMp4 = Find<CheckBox>("ChkKeyPreviewMp4");
            btnKeyBrowse = Find<Button>("BtnKeyBrowse");
            btnKeyRun = Find<Button>("BtnKeyRun");
            btnKeyReset = Find<Button>("BtnKeyReset");
            btnFpsOrig = Find<Button>("BtnFpsOrig");
            btnFps25 = Find<Button>("BtnFps25");
            btnFps30 = Find<Button>("BtnFps30");

            txtShdInput = Find<TextBox>("TxtShdInput");
            txtShdOut = Find<TextBox>("TxtShdOut");
            txtShdOnly = Find<TextBox>("TxtShdOnly");
            btnShdInBrowse = Find<Button>("BtnShdInBrowse");
            btnShdOutBrowse = Find<Button>("BtnShdOutBrowse");
            btnShdRun = Find<Button>("BtnShdRun");
            btnShdReset = Find<Button>("BtnShdReset");
            btnShdResetParams = Find<Button>("BtnShdResetParams");
            btnShdNextFrame = Find<Button>("BtnShdNextFrame");
            imgShdPreview = Find<Image>("ImgShdPreview");
            txtShdPrevInfo = Find<TextBlock>("TxtShdPrevInfo");

            sldHorizon = Find<Slider>("SldHorizon");
            sldAzimuth = Find<Slider>("SldAzimuth");
            sldElevation = Find<Slider>("SldElevation");
            sldSoftness = Find<Slider>("SldSoftness");
            sldStrength = Find<Slider>("SldStrength");
            valHorizon = Find<TextBlock>("ValHorizon");
            valAzimuth = Find<TextBlock>("ValAzimuth");
            valElevation = Find<TextBlock>("ValElevation");
            valSoftness = Find<TextBlock>("ValSoftness");
            valStrength = Find<TextBlock>("ValStrength");

            rbAo3d = Find<RadioButton>("RbAo3d");
            rbAo2d = Find<RadioButton>("RbAo2d");
            cardAo3d = Find<StackPanel>("CardAo3d");
            cardAo2d = Find<StackPanel>("CardAo2d");
            txtAoFg = Find<TextBox>("TxtAoFg");
            txtAoDepth = Find<TextBox>("TxtAoDepth");
            txtAo2dInput = Find<TextBox>("TxtAo2dInput");
            btnAoFgBrowse = Find<Button>("BtnAoFgBrowse");
            btnAoDepFile = Find<Button>("BtnAoDepFile");
            btnAoDepDir = Find<Button>("BtnAoDepDir");
            btnAo2dFile = Find<Button>("BtnAo2dFile");
            btnAo2dDir = Find<Button>("BtnAo2dDir");
            btnAoRun = Find<Button>("BtnAoRun");
            btnAoBatch = Find<Button>("BtnAoBatch");
            btnAoReset = Find<Button>("BtnAoReset");
            btnAoNextFrame = Find<Button>("BtnAoNextFrame");
            btnAoViewMode = Find<Button>("BtnAoViewMode");
            sldAoPrevStrength = Find<Slider>("SldAoPrevStrength");
            valAoPrevStrength = Find<TextBlock>("ValAoPrevStrength");
            sldAoPrevRadius = Find<Slider>("SldAoPrevRadius");
            valAoPrevRadius = Find<TextBlock>("ValAoPrevRadius");
            txtAoPrevInfo = Find<TextBlock>("TxtAoPrevInfo");
            imgAoPreview = Find<Image>("ImgAoPreview");

            rbNdLocal = Find<RadioButton>("RbNdLocal");
            rbNdExtract = Find<RadioButton>("RbNdExtract");
            rbNdEnhance = Find<RadioButton>("RbNdEnhance");
            cardNdLocal = Find<StackPanel>("CardNdLocal");
            cardNdExtract = Find<StackPanel>("CardNdExtract");
            cardNdEnhance = Find<StackPanel>("CardNdEnhance");
            dotLocalCard = Find<Ellipse>("DotLocalCard");
            txtLocalEngineInfo = Find<TextBlock>("TxtLocalEngineInfo");
            btnLocalEngineBrowse = Find<Button>("BtnLocalEngineBrowse");
            txtLocalIn = Find<TextBox>("TxtLocalIn");
            btnLocalInFile = Find<Button>("BtnLocalInFile");
            btnLocalInDir = Find<Button>("BtnLocalInDir");
            txtLocalOut = Find<TextBox>("TxtLocalOut");
            btnLocalOutBrowse = Find<Button>("BtnLocalOutBrowse");
            rbLocalBoth = Find<RadioButton>("RbLocalBoth");
            rbLocalNorm = Find<RadioButton>("RbLocalNorm");
            rbLocalDep = Find<RadioButton>("RbLocalDep");
            txtLocalNormRes = Find<TextBox>("TxtLocalNormRes");
            txtLocalDepRes = Find<TextBox>("TxtLocalDepRes");
            txtLocalFps = Find<TextBox>("TxtLocalFps");
            txtLocalMaxLen = Find<TextBox>("TxtLocalMaxLen");
            btnLocalFps0 = Find<Button>("BtnLocalFps0");
            btnLocalFps25 = Find<Button>("BtnLocalFps25");
            btnLocalFps30 = Find<Button>("BtnLocalFps30");
            rbOffloadModel = Find<RadioButton>("RbOffloadModel");
            rbOffloadSeq = Find<RadioButton>("RbOffloadSeq");
            rbOffloadNone = Find<RadioButton>("RbOffloadNone");
            chkLocalOverwrite = Find<CheckBox>("ChkLocalOverwrite");
            btnLocalRun = Find<Button>("BtnLocalRun");
            btnLocalTest16 = Find<Button>("BtnLocalTest16");
            btnLocalReset = Find<Button>("BtnLocalReset");
            txtNdInDir = Find<TextBox>("TxtNdInDir");
            txtNdOutDir = Find<TextBox>("TxtNdOutDir");
            txtNdOnly = Find<TextBox>("TxtNdOnly");
            btnNdInBrowse = Find<Button>("BtnNdInBrowse");
            btnNdOutBrowse = Find<Button>("BtnNdOutBrowse");
            btnNdRunApi = Find<Button>("BtnNdRunApi");
            btnNdLocalMp4 = Find<Button>("BtnNdLocalMp4");
            btnNdOpenCfg = Find<Button>("BtnNdOpenCfg");
            btnNdResetA = Find<Button>("BtnNdResetA");
            txtEnhNormal = Find<TextBox>("TxtEnhNormal");
            txtEnhFg = Find<TextBox>("TxtEnhFg");
            btnEnhNormBrowse = Find<Button>("BtnEnhNormBrowse");
            btnEnhFgBrowse = Find<Button>("BtnEnhFgBrowse");
            btnEnhRun = Find<Button>("BtnEnhRun");
            btnNdResetB = Find<Button>("BtnNdResetB");
            sldEnhSharpen = Find<Slider>("SldEnhSharpen");
            sldEnhBump = Find<Slider>("SldEnhBump");
            sldEnhLogo = Find<Slider>("SldEnhLogo");
            valEnhSharpen = Find<TextBlock>("ValEnhSharpen");
            valEnhBump = Find<TextBlock>("ValEnhBump");
            valEnhLogo = Find<TextBlock>("ValEnhLogo");
            btnNdNextFrame = Find<Button>("BtnNdNextFrame");
            rbNdViewNormal = Find<RadioButton>("RbNdViewNormal");
            rbNdViewDepth = Find<RadioButton>("RbNdViewDepth");
            rbNdViewSplit = Find<RadioButton>("RbNdViewSplit");
            rbNdViewRelight = Find<RadioButton>("RbNdViewRelight");
            txtNdPrevInfo = Find<TextBlock>("TxtNdPrevInfo");
            imgNdPreview = Find<Image>("ImgNdPreview");

            statusPill = Find<Border>("StatusPill");
            txtRunState = Find<TextBlock>("TxtRunState");
            prgBar = Find<ProgressBar>("PrgBar");
            btnStop = Find<Button>("BtnStop");
            btnOpenOut = Find<Button>("BtnOpenOut");
            btnClearLog = Find<Button>("BtnClearLog");
            txtLog = Find<TextBox>("TxtLog");
        }

        private void WireEvents()
        {
            // Navigation
            navKeying.Checked += (s, e) => SwitchPage(0);
            navShadow.Checked += (s, e) => SwitchPage(1);
            navContactAo.Checked += (s, e) => SwitchPage(2);
            navNormalDepth.Checked += (s, e) => SwitchPage(3);

            btnOpenGuide.Click += (s, e) =>
            {
                string doc = System.IO.Path.Combine(appDir, "使用说明.md");
                if (File.Exists(doc)) Process.Start(doc);
                else MessageBox.Show("未找到 使用说明.md", "提示");
            };

            // Drag & Drop support
            WireFileDrop(dropKeyMov, txtKeyInput, true);
            WireFileDrop(txtKeyInput, txtKeyInput, false);
            WireFileDrop(txtShdInput, txtShdInput, false);
            WireFileDrop(Find<Border>("DropShdPreview"), txtShdInput, true);
            WireFileDrop(txtShdOut, txtShdOut, false);
            WireFileDrop(txtAoFg, txtAoFg, false);
            WireAoPreviewDrop(Find<Border>("DropAoPreview"));
            WireFileDrop(txtAoDepth, txtAoDepth, false);
            WireFileDrop(txtAo2dInput, txtAo2dInput, false);
            WireFileDrop(txtLocalIn, txtLocalIn, false);
            WireFileDrop(txtLocalOut, txtLocalOut, false);
            WireFileDrop(txtNdInDir, txtNdInDir, false);
            WireFileDrop(txtNdOutDir, txtNdOutDir, false);
            WireFileDrop(txtEnhNormal, txtEnhNormal, false);
            WireFileDrop(txtEnhFg, txtEnhFg, false);
            WireNdPreviewDrop(Find<Border>("DropNdPreview"));

            // Keying page
            btnKeyBrowse.Click += (s, e) => BrowseFile(txtKeyInput, "视频文件 (*.mov;*.mp4;*.mkv)|*.mov;*.mp4;*.mkv|所有文件 (*.*)|*.*");
            btnFpsOrig.Click += (s, e) => { txtKeyFps.Text = ""; rbKeyExport.IsChecked = true; };
            btnFps25.Click += (s, e) => { txtKeyFps.Text = "25"; rbKeyExport.IsChecked = true; };
            btnFps30.Click += (s, e) => { txtKeyFps.Text = "30"; rbKeyExport.IsChecked = true; };
            btnKeyRun.Click += async (s, e) => await RunKeyingAsync();
            btnKeyReset.Click += (s, e) =>
            {
                txtKeyInput.Text = "";
                rbKeyQa.IsChecked = true;
                txtKeyFps.Text = "30";
                chkKeyPreviewMp4.IsChecked = true;
                AppendLog("[重置] 已恢复 4K 绿幕精抠默认设置。");
            };

            // Shadow page
            btnShdInBrowse.Click += (s, e) => BrowseFolder(txtShdInput);
            btnShdOutBrowse.Click += (s, e) => BrowseFolder(txtShdOut);
            txtShdInput.TextChanged += (s, e) => TryLoadShadowPreviewFromDir(txtShdInput.Text);
            btnShdNextFrame.Click += (s, e) => CycleShadowPreviewFrame();
            btnShdResetParams.Click += (s, e) =>
            {
                sldHorizon.Value = 0.50;
                sldAzimuth.Value = 28;
                sldElevation.Value = 52;
                sldSoftness.Value = 2.6;
                sldStrength.Value = 0.58;
                AppendLog("[重置] 已恢复 3D 透视阴影默认光影参数。");
            };
            btnShdReset.Click += (s, e) =>
            {
                txtShdInput.Text = "";
                txtShdOut.Text = "";
                txtShdOnly.Text = "";
                sldHorizon.Value = 0.50;
                sldAzimuth.Value = 28;
                sldElevation.Value = 52;
                sldSoftness.Value = 2.6;
                sldStrength.Value = 0.58;
                InitDefaultSilhouette();
                RenderShadowPreview();
                AppendLog("[重置] 已清空路径并恢复 3D 透视阴影全部默认设置。");
            };
            sldHorizon.ValueChanged += (s, e) => { valHorizon.Text = sldHorizon.Value.ToString("0.00", CultureInfo.InvariantCulture); RenderShadowPreview(); };
            sldAzimuth.ValueChanged += (s, e) => { valAzimuth.Text = Math.Round(sldAzimuth.Value) + "°"; RenderShadowPreview(); };
            sldElevation.ValueChanged += (s, e) => { valElevation.Text = Math.Round(sldElevation.Value) + "°"; RenderShadowPreview(); };
            sldSoftness.ValueChanged += (s, e) => { valSoftness.Text = sldSoftness.Value.ToString("0.0", CultureInfo.InvariantCulture); RenderShadowPreview(); };
            sldStrength.ValueChanged += (s, e) => { valStrength.Text = sldStrength.Value.ToString("0.00", CultureInfo.InvariantCulture); RenderShadowPreview(); };
            btnShdRun.Click += async (s, e) => await RunShadow3dAsync();

            InitDefaultSilhouette();
            RenderShadowPreview();

            // Contact AO page
            rbAo3d.Checked += (s, e) => UpdateAoModeUi();
            rbAo2d.Checked += (s, e) => UpdateAoModeUi();
            btnAoFgBrowse.Click += (s, e) => BrowseFolder(txtAoFg);
            btnAoDepFile.Click += (s, e) => BrowseFile(txtAoDepth, "深度视频 (*.mov;*.mp4)|*.mov;*.mp4|所有文件 (*.*)|*.*");
            btnAoDepDir.Click += (s, e) => BrowseFolder(txtAoDepth);
            btnAo2dFile.Click += (s, e) => BrowseFile(txtAo2dInput, "媒体文件 (*.png;*.mov;*.mp4)|*.png;*.mov;*.mp4|所有文件 (*.*)|*.*");
            btnAo2dDir.Click += (s, e) => BrowseFolder(txtAo2dInput);
            txtAoFg.TextChanged += (s, e) => { if (rbAo3d.IsChecked == true) TryLoadAoPreviewFromPath(txtAoFg.Text); };
            txtAo2dInput.TextChanged += (s, e) => { if (rbAo2d.IsChecked == true) TryLoadAoPreviewFromPath(txtAo2dInput.Text); };
            btnAoNextFrame.Click += (s, e) => CycleAoPreviewFrame();
            btnAoViewMode.Click += (s, e) =>
            {
                aoPurePassView = !aoPurePassView;
                btnAoViewMode.Content = aoPurePassView ? "合成" : "纯AO";
                RenderAoPreview();
            };
            sldAoPrevStrength.ValueChanged += (s, e) => { valAoPrevStrength.Text = sldAoPrevStrength.Value.ToString("0.00", CultureInfo.InvariantCulture); RenderAoPreview(); };
            sldAoPrevRadius.ValueChanged += (s, e) => { valAoPrevRadius.Text = sldAoPrevRadius.Value.ToString("0.0", CultureInfo.InvariantCulture) + "x"; RenderAoPreview(); };
            btnAoRun.Click += async (s, e) =>
            {
                if (rbAo3d.IsChecked == true) await RunContactAo3dAsync(false);
                else await RunContactAo2dAsync();
            };
            btnAoBatch.Click += async (s, e) => await RunContactAo3dAsync(true);
            btnAoReset.Click += (s, e) =>
            {
                rbAo3d.IsChecked = true;
                txtAoFg.Text = "";
                txtAoDepth.Text = "";
                txtAo2dInput.Text = "";
                sldAoPrevStrength.Value = 0.85;
                sldAoPrevRadius.Value = 1.0;
                aoPurePassView = false;
                btnAoViewMode.Content = "纯AO";
                InitDefaultAoSilhouette();
                RenderAoPreview();
                AppendLog("[重置] 已恢复 Contact AO 默认设置。");
            };

            InitDefaultAoSilhouette();
            RenderAoPreview();

            // Normal & Depth page
            rbNdLocal.Checked += (s, e) => UpdateNdModeUi();
            rbNdExtract.Checked += (s, e) => UpdateNdModeUi();
            rbNdEnhance.Checked += (s, e) => UpdateNdModeUi();
            btnLocalEngineBrowse.Click += (s, e) =>
            {
                using (System.Windows.Forms.FolderBrowserDialog dlg = new System.Windows.Forms.FolderBrowserDialog())
                {
                    dlg.Description = "选择包含 run_local_passes.py 与 .venv 的 local_normal_depth 文件夹";
                    if (Directory.Exists(localEngineDir)) dlg.SelectedPath = localEngineDir;
                    if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                    {
                        localEngineDir = dlg.SelectedPath;
                        RefreshLocalAiStatusUi();
                    }
                }
            };
            btnLocalInFile.Click += (s, e) => BrowseFile(txtLocalIn, "视频文件 (*.mov;*.mp4;*.mkv;*.avi;*.webm)|*.mov;*.mp4;*.mkv;*.avi;*.webm|所有文件 (*.*)|*.*");
            btnLocalInDir.Click += (s, e) => BrowseFolder(txtLocalIn);
            btnLocalOutBrowse.Click += (s, e) => BrowseFolder(txtLocalOut);
            txtLocalIn.TextChanged += (s, e) => { if (rbNdLocal.IsChecked == true) TriggerNdPreviewReload(true); };
            txtLocalOut.TextChanged += (s, e) => { if (rbNdLocal.IsChecked == true) TriggerNdPreviewReload(false); };
            rbLocalBoth.Checked += (s, e) => { if (rbNdViewSplit != null) rbNdViewSplit.IsChecked = true; };
            rbLocalNorm.Checked += (s, e) => { if (rbNdViewNormal != null) rbNdViewNormal.IsChecked = true; };
            rbLocalDep.Checked += (s, e) => { if (rbNdViewDepth != null) rbNdViewDepth.IsChecked = true; };
            btnLocalFps0.Click += (s, e) => txtLocalFps.Text = "0";
            btnLocalFps25.Click += (s, e) => txtLocalFps.Text = "25";
            btnLocalFps30.Click += (s, e) => txtLocalFps.Text = "30";
            btnLocalRun.Click += async (s, e) => await RunLocalNormalDepthAsync(false);
            btnLocalTest16.Click += async (s, e) => await RunLocalNormalDepthAsync(true);
            btnLocalReset.Click += (s, e) =>
            {
                txtLocalIn.Text = "";
                txtLocalOut.Text = "";
                rbLocalBoth.IsChecked = true;
                txtLocalNormRes.Text = "1024";
                txtLocalDepRes.Text = "1920";
                txtLocalFps.Text = "0";
                txtLocalMaxLen.Text = "-1";
                rbOffloadModel.IsChecked = true;
                chkLocalOverwrite.IsChecked = false;
                InitDefaultNdPreview();
                RenderNdPreview();
                AppendLog("[重置] 已恢复本地 GPU 法线/深度提取默认设置。");
            };
            btnNdInBrowse.Click += (s, e) => BrowseFolder(txtNdInDir);
            btnNdOutBrowse.Click += (s, e) => BrowseFolder(txtNdOutDir);
            txtNdInDir.TextChanged += (s, e) => { if (rbNdExtract.IsChecked == true) TriggerNdPreviewReload(true); };
            btnNdRunApi.Click += async (s, e) => await RunNormalDepthExtractAsync(false);
            btnNdLocalMp4.Click += async (s, e) => await RunNormalDepthExtractAsync(true);
            btnNdOpenCfg.Click += (s, e) =>
            {
                string cfg = System.IO.Path.Combine(coreDir, "runninghub_config.json");
                if (File.Exists(cfg)) Process.Start("notepad.exe", cfg);
                else MessageBox.Show("找不到配置文件: " + cfg, "提示");
            };
            btnNdResetA.Click += (s, e) =>
            {
                txtNdInDir.Text = "";
                txtNdOutDir.Text = "";
                txtNdOnly.Text = "";
                InitDefaultNdPreview();
                RenderNdPreview();
                AppendLog("[重置] 已清空法线/深度提取输入项。");
            };
            btnEnhNormBrowse.Click += (s, e) => BrowseFile(txtEnhNormal, "法线视频 (*.mov;*.mp4)|*.mov;*.mp4|所有文件 (*.*)|*.*");
            btnEnhFgBrowse.Click += (s, e) => BrowseFolder(txtEnhFg);
            txtEnhNormal.TextChanged += (s, e) => { if (rbNdEnhance.IsChecked == true) TriggerNdPreviewReload(true); };
            txtEnhFg.TextChanged += (s, e) => { if (rbNdEnhance.IsChecked == true) TriggerNdPreviewReload(false); };
            sldEnhSharpen.ValueChanged += (s, e) => { valEnhSharpen.Text = sldEnhSharpen.Value.ToString("0.00", CultureInfo.InvariantCulture); RenderNdPreview(); };
            sldEnhBump.ValueChanged += (s, e) => { valEnhBump.Text = sldEnhBump.Value.ToString("0.0", CultureInfo.InvariantCulture); RenderNdPreview(); };
            sldEnhLogo.ValueChanged += (s, e) => { valEnhLogo.Text = sldEnhLogo.Value.ToString("0.000", CultureInfo.InvariantCulture); RenderNdPreview(); };
            btnEnhRun.Click += async (s, e) => await RunNormalEnhanceAsync();
            btnNdResetB.Click += (s, e) =>
            {
                txtEnhNormal.Text = "";
                txtEnhFg.Text = "";
                sldEnhSharpen.Value = 1.05;
                sldEnhBump.Value = 12.0;
                sldEnhLogo.Value = 0.040;
                InitDefaultNdPreview();
                RenderNdPreview();
                AppendLog("[重置] 已恢复法线微纹理增强默认设置。");
            };
            rbNdViewNormal.Checked += (s, e) => RenderNdPreview();
            rbNdViewDepth.Checked += (s, e) => RenderNdPreview();
            rbNdViewSplit.Checked += (s, e) => RenderNdPreview();
            rbNdViewRelight.Checked += (s, e) => RenderNdPreview();
            btnNdNextFrame.Click += (s, e) =>
            {
                ndFrameStep = (ndFrameStep + 1) % 7;
                TriggerNdPreviewReload(false);
            };

            InitDefaultNdPreview();
            RenderNdPreview();

            // Console controls
            btnStop.Click += (s, e) => StopActiveProcess();
            btnOpenOut.Click += (s, e) => OpenLastOutput();
            btnClearLog.Click += (s, e) => txtLog.Clear();

            win.Closing += (s, e) => { if (isRunning) StopActiveProcess(); };
        }

        private void SwitchPage(int idx)
        {
            pageKeying.Visibility = idx == 0 ? Visibility.Visible : Visibility.Collapsed;
            pageShadow.Visibility = idx == 1 ? Visibility.Visible : Visibility.Collapsed;
            pageContactAo.Visibility = idx == 2 ? Visibility.Visible : Visibility.Collapsed;
            pageNormalDepth.Visibility = idx == 3 ? Visibility.Visible : Visibility.Collapsed;
        }

        private void UpdateNdModeUi()
        {
            if (cardNdLocal == null || cardNdExtract == null || cardNdEnhance == null) return;
            cardNdLocal.Visibility = rbNdLocal.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            cardNdExtract.Visibility = rbNdExtract.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            cardNdEnhance.Visibility = rbNdEnhance.IsChecked == true ? Visibility.Visible : Visibility.Collapsed;
            if (rbNdEnhance.IsChecked == true && rbNdViewDepth != null && rbNdViewDepth.IsChecked == true)
                rbNdViewSplit.IsChecked = true;
            TriggerNdPreviewReload(true);
        }

        private void UpdateAoModeUi()
        {
            bool is3d = rbAo3d.IsChecked == true;
            cardAo3d.Visibility = is3d ? Visibility.Visible : Visibility.Collapsed;
            cardAo2d.Visibility = is3d ? Visibility.Collapsed : Visibility.Visible;
            btnAoBatch.Visibility = is3d ? Visibility.Visible : Visibility.Collapsed;
            TryLoadAoPreviewFromPath(is3d ? txtAoFg.Text : txtAo2dInput.Text);
        }

        private void WireAoPreviewDrop(Border target)
        {
            if (target == null) return;
            target.PreviewDragOver += (s, e) =>
            {
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    e.Effects = DragDropEffects.Copy;
                    e.Handled = true;
                    target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#8B5CF6"));
                }
            };
            target.PreviewDragLeave += (s, e) =>
            {
                target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2A3650"));
            };
            target.PreviewDrop += (s, e) =>
            {
                target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2A3650"));
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    string[] files = (string[])e.Data.GetData(DataFormats.FileDrop);
                    if (files != null && files.Length > 0)
                    {
                        if (rbAo2d.IsChecked == true) txtAo2dInput.Text = files[0];
                        else txtAoFg.Text = files[0];
                        e.Handled = true;
                    }
                }
            };
        }

        private void WireFileDrop(UIElement target, TextBox dest, bool highlightBorder)
        {
            Border b = target as Border;
            target.PreviewDragOver += (s, e) =>
            {
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    e.Effects = DragDropEffects.Copy;
                    e.Handled = true;
                    if (highlightBorder && b != null)
                        b.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#10B981"));
                }
            };
            target.PreviewDragLeave += (s, e) =>
            {
                if (highlightBorder && b != null)
                    b.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2C3852"));
            };
            target.PreviewDrop += (s, e) =>
            {
                if (highlightBorder && b != null)
                    b.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2C3852"));
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    string[] files = (string[])e.Data.GetData(DataFormats.FileDrop);
                    if (files != null && files.Length > 0)
                    {
                        dest.Text = files[0];
                        e.Handled = true;
                    }
                }
            };
        }

        private void BrowseFile(TextBox target, string filter)
        {
            Microsoft.Win32.OpenFileDialog dlg = new Microsoft.Win32.OpenFileDialog { Filter = filter };
            if (dlg.ShowDialog() == true) target.Text = dlg.FileName;
        }

        private void BrowseFolder(TextBox target)
        {
            using (System.Windows.Forms.FolderBrowserDialog dlg = new System.Windows.Forms.FolderBrowserDialog())
            {
                if (Directory.Exists(target.Text)) dlg.SelectedPath = target.Text;
                if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                    target.Text = dlg.SelectedPath;
            }
        }

        private string DetectLocalEngineDir()
        {
            List<string> candidates = new List<string>();
            if (!string.IsNullOrEmpty(localEngineDir)) candidates.Add(localEngineDir);
            candidates.Add(System.IO.Path.Combine(appDir, "local_normal_depth"));
            try
            {
                DirectoryInfo parent = Directory.GetParent(appDir.TrimEnd('\\', '/'));
                if (parent != null) candidates.Add(System.IO.Path.Combine(parent.FullName, "local_normal_depth"));
            }
            catch { }
            string envDir = Environment.GetEnvironmentVariable("PLUTO_LOCAL_AI_DIR");
            if (!string.IsNullOrEmpty(envDir)) candidates.Add(envDir);

            foreach (string c in candidates)
            {
                if (IsValidLocalEngineDir(c)) return c;
            }
            return localEngineDir ?? "";
        }

        private bool IsValidLocalEngineDir(string dir)
        {
            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir)) return false;
            string py = System.IO.Path.Combine(dir, ".venv", "Scripts", "python.exe");
            string sc = System.IO.Path.Combine(dir, "run_local_passes.py");
            return File.Exists(py) && File.Exists(sc);
        }

        private void RefreshLocalAiStatusUi()
        {
            bool ready = IsValidLocalEngineDir(localEngineDir);
            win.Dispatcher.BeginInvoke(new Action(() =>
            {
                Brush ok = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#10B981"));
                Brush warn = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F59E0B"));
                if (dotLocalAi != null) dotLocalAi.Fill = ready ? ok : warn;
                if (txtLocalAiStatus != null)
                {
                    txtLocalAiStatus.Text = ready ? "本地 GPU 引擎就绪" : "本地 GPU 未配置";
                    txtLocalAiStatus.ToolTip = ready ? localEngineDir : "未找到 local_normal_depth/.venv，可切换 RunningHub 模式或手动指定目录";
                }
                if (dotLocalCard != null) dotLocalCard.Fill = ready ? ok : warn;
                if (txtLocalEngineInfo != null)
                {
                    txtLocalEngineInfo.Text = ready
                        ? ("本地离线引擎就绪 · " + System.IO.Path.GetFileName(localEngineDir.TrimEnd('\\', '/')))
                        : "未检测到 local_normal_depth (.venv + run_local_passes.py)，请点击右侧指定目录";
                    txtLocalEngineInfo.ToolTip = ready ? localEngineDir : null;
                }
            }));
        }

        private async void CheckEnvironmentAsync()
        {
            string nodeVer = await GetCmdVersion("node", "-v");
            bool hasFfmpeg = !string.IsNullOrEmpty(await GetCmdVersion("ffmpeg", "-version"));
            localEngineDir = DetectLocalEngineDir();
            bool hasLocalAi = IsValidLocalEngineDir(localEngineDir);

            await win.Dispatcher.InvokeAsync(new Action(() =>
            {
                Brush ok = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#10B981"));
                Brush err = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#EF4444"));

                dotNode.Fill = !string.IsNullOrEmpty(nodeVer) ? ok : err;
                txtNodeStatus.Text = !string.IsNullOrEmpty(nodeVer) ? ("Node " + nodeVer) : "Node.js 缺失";

                dotFfmpeg.Fill = hasFfmpeg ? ok : err;
                txtFfmpegStatus.Text = hasFfmpeg ? "FFmpeg 就绪" : "FFmpeg 缺失";

                AppendLog("[系统] 核心脚本目录: " + coreDir);
                if (hasLocalAi) AppendLog("[系统] 本地 GPU 法线/深度引擎: " + localEngineDir);
                if (string.IsNullOrEmpty(nodeVer)) AppendLog("[警告] 未检测到 Node.js，请安装 v18+。");
                if (!hasFfmpeg) AppendLog("[警告] 未检测到 FFmpeg，请加入系统 PATH。");
            }));
            RefreshLocalAiStatusUi();
        }

        private Task<string> GetCmdVersion(string file, string args)
        {
            return Task.Run(() =>
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = file,
                        Arguments = args,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true
                    };
                    using (Process p = Process.Start(psi))
                    {
                        string line = p.StandardOutput.ReadLine();
                        p.WaitForExit(3000);
                        return p.ExitCode == 0 ? (line ?? "OK").Trim() : "";
                    }
                }
                catch { return ""; }
            });
        }

        private string Quote(string s)
        {
            return "\"" + s.Trim().Trim('"') + "\"";
        }

        private async Task RunKeyingAsync()
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string mov = txtKeyInput.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(mov) || !File.Exists(mov))
            {
                MessageBox.Show("请先选择或拖入绿幕原片视频 (.mov / .mp4)。", "缺少输入");
                return;
            }
            string script = System.IO.Path.Combine(coreDir, "key_greenscreen_4k.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            string dir = System.IO.Path.GetDirectoryName(mov);
            string stem = System.IO.Path.GetFileNameWithoutExtension(mov);

            if (rbKeyQa.IsChecked == true)
            {
                string qaOut = System.IO.Path.Combine(dir, stem + "_key_qa.png");
                lastOutputPath = dir;
                int code = await RunProcessAsync("node", string.Format("{0} qa {1} {2}", Quote(script), Quote(mov), Quote(qaOut)), "4K 绿幕 QA 抽帧核验");
                if (code == 0 && File.Exists(qaOut))
                {
                    AppendLog("✅ 已自动打开 QA 核验图: " + qaOut);
                    try { Process.Start(qaOut); } catch { }
                }
            }
            else
            {
                string outDir = System.IO.Path.Combine(dir, stem + "_rekey_4k");
                string fpsStr = txtKeyFps.Text.Trim();
                string args = string.Format("{0} export {1} {2} {3}", Quote(script), Quote(mov), Quote(outDir), Quote(stem));
                if (!string.IsNullOrEmpty(fpsStr)) args += " " + fpsStr;

                lastOutputPath = outDir;
                int code = await RunProcessAsync("node", args, "4K 绿幕全序列导出");
                if (code == 0 && chkKeyPreviewMp4.IsChecked == true)
                {
                    string prevMp4 = System.IO.Path.Combine(dir, stem + "_rekey_preview.mp4");
                    string fpsOpt = string.IsNullOrEmpty(fpsStr) ? "" : ("-framerate " + fpsStr + " ");
                    string pngPat = System.IO.Path.Combine(outDir, stem + ".%04d.png");
                    string ffArgs = string.Format(
                        "-y -v error {0}-start_number 1 -i {1} -f lavfi -i \"color=c=0x485060:s=1080x1920\" -filter_complex \"[0:v]scale=1080:1920:flags=area[fg];[1:v][fg]overlay=shortest=1:format=auto[v]\" -map \"[v]\" -c:v libx264 -pix_fmt yuv420p -crf 18 {2}",
                        fpsOpt, Quote(pngPat), Quote(prevMp4)
                    );
                    int ffCode = await RunProcessAsync("ffmpeg", ffArgs, "生成中灰蓝底 1080p 预览 MP4");
                    if (ffCode == 0) AppendLog("✅ 预览 MP4 已生成: " + prevMp4);
                }
            }
        }

        private async Task RunShadow3dAsync()
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string inDir = txtShdInput.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(inDir) || !Directory.Exists(inDir))
            {
                MessageBox.Show("请先选择或拖入前景 PNG 序列文件夹。", "缺少输入");
                return;
            }
            string script = System.IO.Path.Combine(coreDir, "auto_3d_shadow_pass.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            StringBuilder sb = new StringBuilder();
            sb.Append(Quote(script)).Append(" ").Append(Quote(inDir));
            sb.AppendFormat(CultureInfo.InvariantCulture,
                " --horizon {0:0.00} --azimuth {1:0} --elevation {2:0} --softness {3:0.0} --strength {4:0.00}",
                sldHorizon.Value, sldAzimuth.Value, sldElevation.Value, sldSoftness.Value, sldStrength.Value);

            string outDir = txtShdOut.Text.Trim().Trim('"');
            if (!string.IsNullOrEmpty(outDir))
            {
                sb.Append(" --out-dir ").Append(Quote(outDir));
                lastOutputPath = outDir;
            }
            else
            {
                lastOutputPath = System.IO.Path.Combine(inDir, "_05_Nuke_3D阴影通道_16bitPNG");
            }

            string only = txtShdOnly.Text.Trim();
            if (!string.IsNullOrEmpty(only)) sb.Append(" --only ").Append(Quote(only));

            await RunProcessAsync("node", sb.ToString(), "3D 透视落地阴影生成");
        }

        private async Task RunContactAo3dAsync(bool batchMode)
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string script = System.IO.Path.Combine(coreDir, "contact_shadow_3d_depth.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            if (batchMode)
            {
                lastOutputPath = "";
                await RunProcessAsync("node", Quote(script) + " --batch", "3D Contact AO 自动批量生成");
                return;
            }

            string fg = txtAoFg.Text.Trim().Trim('"');
            string depth = txtAoDepth.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(fg) || (!Directory.Exists(fg) && !File.Exists(fg)))
            {
                MessageBox.Show("请先选择或拖入前景 PNG 序列文件夹。", "缺少输入");
                return;
            }
            if (string.IsNullOrEmpty(depth) || (!Directory.Exists(depth) && !File.Exists(depth)))
            {
                MessageBox.Show("请先选择或拖入对应的 Depth 深度视频或目录。", "缺少输入");
                return;
            }

            string fgParent = Directory.Exists(fg) ? System.IO.Path.GetDirectoryName(fg.TrimEnd('\\', '/')) : System.IO.Path.GetDirectoryName(fg);
            string fgName = System.IO.Path.GetFileName(fg.TrimEnd('\\', '/'));
            lastOutputPath = Directory.Exists(fg) ? System.IO.Path.Combine(fgParent, fgName + "_3d_contact_ao") : fgParent;

            await RunProcessAsync("node", string.Format("{0} {1} {2}", Quote(script), Quote(fg), Quote(depth)), "3D 深度 Contact AO 生成");
        }

        private async Task RunContactAo2dAsync()
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string inp = txtAo2dInput.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(inp) || (!Directory.Exists(inp) && !File.Exists(inp)))
            {
                MessageBox.Show("请先选择或拖入 PNG / 序列文件夹 / 视频。", "缺少输入");
                return;
            }
            string script = System.IO.Path.Combine(coreDir, "contact_shadow.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            lastOutputPath = System.IO.Path.GetDirectoryName(inp.TrimEnd('\\', '/'));
            await RunProcessAsync("node", string.Format("{0} {1}", Quote(script), Quote(inp)), "2D 物理接触阴影生成");
        }

        private async Task<int> RunProcessAsync(string fileName, string arguments, string label, string workingDir = null)
        {
            SetRunningState(true, "运行中 · " + label, "#1E3A8A", "#93C5FD");
            AppendLog("\n────────────────────────────────────────────────────────");
            AppendLog("▶ " + label);
            AppendLog("  $ " + fileName + " " + arguments);

            int exitCode = -1;
            string workDir = string.IsNullOrEmpty(workingDir) ? coreDir : workingDir;
            await Task.Run(() =>
            {
                try
                {
                    ProcessStartInfo psi = new ProcessStartInfo
                    {
                        FileName = fileName,
                        Arguments = arguments,
                        UseShellExecute = false,
                        CreateNoWindow = true,
                        RedirectStandardOutput = true,
                        RedirectStandardError = true,
                        StandardOutputEncoding = Encoding.UTF8,
                        StandardErrorEncoding = Encoding.UTF8,
                        WorkingDirectory = workDir
                    };
                    Process proc = new Process { StartInfo = psi };
                    activeProcess = proc;

                    proc.OutputDataReceived += (s, e) =>
                    {
                        if (e.Data != null)
                        {
                            string line = e.Data;
                            if (line.Contains("\r"))
                            {
                                string[] parts = line.Split('\r');
                                line = parts[parts.Length - 1];
                            }
                            if (!string.IsNullOrWhiteSpace(line)) AppendLog(line);
                        }
                    };
                    proc.ErrorDataReceived += (s, e) =>
                    {
                        if (!string.IsNullOrWhiteSpace(e.Data)) AppendLog("[stderr] " + e.Data);
                    };

                    proc.Start();
                    proc.BeginOutputReadLine();
                    proc.BeginErrorReadLine();
                    proc.WaitForExit();
                    exitCode = proc.ExitCode;
                }
                catch (Exception ex)
                {
                    AppendLog("[异常] " + ex.Message);
                }
                finally
                {
                    activeProcess = null;
                }
            });

            if (exitCode == 0)
            {
                SetRunningState(false, "已完成 · " + label, "#064E3B", "#6EE7B7");
                AppendLog("✅ 完成: " + label);
                if (!string.IsNullOrEmpty(lastOutputPath) && Directory.Exists(lastOutputPath))
                    await win.Dispatcher.InvokeAsync(new Action(() => btnOpenOut.IsEnabled = true));
            }
            else
            {
                SetRunningState(false, "已停止 / 出错 (" + exitCode + ")", "#450A0A", "#FCA5A5");
                AppendLog("✗ 退出码: " + exitCode);
            }
            return exitCode;
        }

        private void StopActiveProcess()
        {
            if (activeProcess != null && !activeProcess.HasExited)
            {
                try
                {
                    int pid = activeProcess.Id;
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = "taskkill",
                        Arguments = "/T /F /PID " + pid,
                        UseShellExecute = false,
                        CreateNoWindow = true
                    });
                    AppendLog("■ 已手动终止任务。");
                }
                catch { }
            }
        }

        private void OpenLastOutput()
        {
            if (!string.IsNullOrEmpty(lastOutputPath) && Directory.Exists(lastOutputPath))
                Process.Start("explorer.exe", lastOutputPath);
            else
                MessageBox.Show("输出目录尚未生成或路径无效。", "提示");
        }

        private void SetRunningState(bool running, string text, string pillBg, string pillFg)
        {
            win.Dispatcher.BeginInvoke(new Action(() =>
            {
                isRunning = running;
                txtRunState.Text = text;
                statusPill.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(pillBg));
                txtRunState.Foreground = new SolidColorBrush((Color)ColorConverter.ConvertFromString(pillFg));
                prgBar.IsIndeterminate = running;
                prgBar.Value = running ? 0 : (text.StartsWith("已完成") ? 100 : 0);

                btnStop.IsEnabled = running;
                btnKeyRun.IsEnabled = !running;
                btnShdRun.IsEnabled = !running;
                btnAoRun.IsEnabled = !running;
                btnAoBatch.IsEnabled = !running;
                if (btnLocalRun != null) btnLocalRun.IsEnabled = !running;
                if (btnLocalTest16 != null) btnLocalTest16.IsEnabled = !running;
                if (btnNdRunApi != null) btnNdRunApi.IsEnabled = !running;
                if (btnNdLocalMp4 != null) btnNdLocalMp4.IsEnabled = !running;
                if (btnEnhRun != null) btnEnhRun.IsEnabled = !running;
            }));
        }

        private void AppendLog(string msg)
        {
            win.Dispatcher.BeginInvoke(new Action(() =>
            {
                txtLog.AppendText(msg + Environment.NewLine);
                txtLog.ScrollToEnd();
            }));
        }

        // ==================== LIVE 3D PERSPECTIVE SHADOW PREVIEW ====================
        private void BuildDefaultSilhouette(byte[] fgBgra, float[] alpha, out double footU, out double footV, out int minFgY)
        {
            Array.Clear(fgBgra, 0, fgBgra.Length);
            Array.Clear(alpha, 0, alpha.Length);
            minFgY = PH;

            // Stylized standing basketball player silhouette for instant preview
            for (int y = 0; y < PH; y++)
            {
                double ny = (double)y / PH;
                for (int x = 0; x < PW; x++)
                {
                    double nx = (double)x / PW;
                    bool hit = false;
                    byte cr = 215, cg = 225, cb = 240;

                    // Head
                    double hx = (nx - 0.50) / 0.068, hy = (ny - 0.30) / 0.052;
                    if (hx * hx + hy * hy <= 1.0) { hit = true; cr = 228; cg = 200; cb = 178; }
                    // Neck + Torso/Jersey
                    if (ny >= 0.35 && ny <= 0.57 && Math.Abs(nx - 0.50) <= 0.115 - (ny - 0.35) * 0.12)
                    { hit = true; cr = 56; cg = 72; cb = 98; }
                    // Left & Right Arms (neutral standing pose)
                    if (ny >= 0.37 && ny <= 0.58 && Math.Abs(nx - 0.36) <= 0.030) { hit = true; cr = 70; cg = 86; cb = 114; }
                    if (ny >= 0.37 && ny <= 0.58 && Math.Abs(nx - 0.64) <= 0.030) { hit = true; cr = 70; cg = 86; cb = 114; }
                    // Left & Right Legs + Shoes down to y=0.84
                    if (ny >= 0.56 && ny <= 0.84)
                    {
                        double t = (ny - 0.56) / 0.28;
                        double lx = 0.455 - t * 0.025;
                        double rx = 0.545 + t * 0.025;
                        if (Math.Abs(nx - lx) <= 0.042 - t * 0.010 || Math.Abs(nx - rx) <= 0.042 - t * 0.010)
                        {
                            hit = true;
                            if (ny > 0.80) { cr = 235; cg = 238; cb = 244; } else { cr = 42; cg = 50; cb = 66; }
                        }
                    }

                    if (hit)
                    {
                        if (y < minFgY) minFgY = y;
                        int idx = y * PW + x;
                        alpha[idx] = 1.0f;
                        fgBgra[idx * 4 + 0] = cb;
                        fgBgra[idx * 4 + 1] = cg;
                        fgBgra[idx * 4 + 2] = cr;
                        fgBgra[idx * 4 + 3] = 255;
                    }
                }
            }
            if (minFgY >= PH) minFgY = (int)(PH * 0.25);
            footU = PW * 0.50;
            footV = PH * 0.84;
        }

        private void InitDefaultSilhouette()
        {
            int unusedMinY;
            BuildDefaultSilhouette(prevFgBgra, prevAlpha, out prevFootU, out prevFootV, out unusedMinY);
            if (txtShdPrevInfo != null) txtShdPrevInfo.Text = "默认站姿人物 · 拖入目录可看实拍帧";
        }

        private void TryLoadShadowPreviewFromDir(string rawPath)
        {
            string dir = (rawPath ?? "").Trim().Trim('"');
            shdPngList.Clear();
            shdPngIdx = 0;

            if (!string.IsNullOrEmpty(dir) && File.Exists(dir) && dir.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
            {
                dir = System.IO.Path.GetDirectoryName(dir);
            }

            if (string.IsNullOrEmpty(dir) || !Directory.Exists(dir))
            {
                InitDefaultSilhouette();
                RenderShadowPreview();
                return;
            }

            try
            {
                string[] direct = Directory.GetFiles(dir, "*.png");
                if (direct.Length > 0)
                {
                    Array.Sort(direct, StringComparer.OrdinalIgnoreCase);
                    shdPngList.AddRange(direct);
                }
                else
                {
                    foreach (string sub in Directory.GetDirectories(dir))
                    {
                        string name = System.IO.Path.GetFileName(sub);
                        if (name.StartsWith("_") || name.Equals("temp", StringComparison.OrdinalIgnoreCase)) continue;
                        string[] subPngs = Directory.GetFiles(sub, "*.png");
                        if (subPngs.Length > 0)
                        {
                            Array.Sort(subPngs, StringComparer.OrdinalIgnoreCase);
                            shdPngList.AddRange(subPngs);
                            break;
                        }
                    }
                }

                if (shdPngList.Count > 0)
                {
                    shdPngIdx = shdPngList.Count / 2;
                    LoadPngIntoPreview(shdPngList[shdPngIdx]);
                    RenderShadowPreview();
                }
                else
                {
                    InitDefaultSilhouette();
                    RenderShadowPreview();
                }
            }
            catch
            {
                InitDefaultSilhouette();
                RenderShadowPreview();
            }
        }

        private void CycleShadowPreviewFrame()
        {
            if (shdPngList.Count == 0)
            {
                TryLoadShadowPreviewFromDir(txtShdInput.Text);
                return;
            }
            int step = Math.Max(1, shdPngList.Count / 8);
            shdPngIdx = (shdPngIdx + step) % shdPngList.Count;
            LoadPngIntoPreview(shdPngList[shdPngIdx]);
            RenderShadowPreview();
        }

        private void LoadPngIntoPreview(string pngPath)
        {
            BitmapImage src = new BitmapImage();
            src.BeginInit();
            src.CacheOption = BitmapCacheOption.OnLoad;
            src.UriSource = new Uri(pngPath, UriKind.Absolute);
            src.DecodePixelHeight = PH;
            src.EndInit();
            src.Freeze();

            FormatConvertedBitmap conv = new FormatConvertedBitmap(src, PixelFormats.Bgra32, null, 0);
            int sw = conv.PixelWidth;
            int sh = conv.PixelHeight;
            byte[] srcPix = new byte[sw * sh * 4];
            conv.CopyPixels(srcPix, sw * 4, 0);

            Array.Clear(prevFgBgra, 0, prevFgBgra.Length);
            Array.Clear(prevAlpha, 0, prevAlpha.Length);

            double scale = Math.Min((double)PW / sw, (double)PH / sh);
            int dw = Math.Max(1, (int)Math.Round(sw * scale));
            int dh = Math.Max(1, (int)Math.Round(sh * scale));
            int ox = (PW - dw) / 2;
            int oy = (PH - dh) / 2;

            int maxFootY = 0;
            List<int> footXs = new List<int>();

            for (int y = 0; y < dh; y++)
            {
                int sy = Math.Min(sh - 1, (int)(y / scale));
                int dy = oy + y;
                if (dy < 0 || dy >= PH) continue;
                for (int x = 0; x < dw; x++)
                {
                    int sx = Math.Min(sw - 1, (int)(x / scale));
                    int dx = ox + x;
                    if (dx < 0 || dx >= PW) continue;

                    int si = (sy * sw + sx) * 4;
                    int di = dy * PW + dx;
                    byte a = srcPix[si + 3];
                    prevFgBgra[di * 4 + 0] = srcPix[si + 0];
                    prevFgBgra[di * 4 + 1] = srcPix[si + 1];
                    prevFgBgra[di * 4 + 2] = srcPix[si + 2];
                    prevFgBgra[di * 4 + 3] = a;
                    prevAlpha[di] = a / 255.0f;

                    if (a > 110 && dy > maxFootY) maxFootY = dy;
                }
            }

            if (maxFootY > 10)
            {
                for (int y = Math.Max(0, maxFootY - 4); y <= maxFootY; y++)
                    for (int x = 0; x < PW; x++)
                        if (prevAlpha[y * PW + x] > 0.45f) footXs.Add(x);

                prevFootV = maxFootY;
                if (footXs.Count > 0)
                {
                    footXs.Sort();
                    prevFootU = footXs[footXs.Count / 2];
                }
                else prevFootU = PW * 0.5;
            }
            else
            {
                prevFootU = PW * 0.5;
                prevFootV = PH * 0.84;
            }

            if (txtShdPrevInfo != null)
                txtShdPrevInfo.Text = string.Format("实拍帧 {0}/{1} · {2}", shdPngIdx + 1, shdPngList.Count, System.IO.Path.GetFileName(pngPath));
        }

        private void RenderShadowPreview()
        {
            if (imgShdPreview == null || sldHorizon == null) return;
            if (shdPreviewBmp == null)
            {
                shdPreviewBmp = new WriteableBitmap(PW, PH, 96, 96, PixelFormats.Bgra32, null);
                imgShdPreview.Source = shdPreviewBmp;
            }

            double horizon = sldHorizon.Value;
            double azRad = sldAzimuth.Value * Math.PI / 180.0;
            double elRad = sldElevation.Value * Math.PI / 180.0;
            double softness = sldSoftness.Value;
            double strength = sldStrength.Value;

            double cx = PW * 0.5;
            double cy = PH * 0.5;
            double fovRad = 42.0 * Math.PI / 180.0;
            double f = (PH * 0.5) / Math.Tan(fovRad * 0.5);
            double vHoriz = PH * horizon;
            double pitch = Math.Atan((cy - vHoriz) / f);
            double sinP = Math.Sin(pitch);
            double cosP = Math.Cos(pitch);
            double hCam = 1.25;

            double castX = Math.Sin(azRad);
            double castZ = -Math.Cos(azRad);
            double rx = -castX;
            double ry = Math.Tan(elRad);
            double rz = -castZ;

            double nx = -0.45 * castX;
            double nz = (castZ <= 0 ? 1.0 : -1.0) * 0.55 - 0.45 * castZ;
            double nLen = Math.Sqrt(nx * nx + nz * nz);
            if (nLen < 1e-6) nLen = 1.0;
            nx /= nLen; nz /= nLen;
            double denom = rx * nx + rz * nz;
            if (Math.Abs(denom) < 1e-4) denom = denom >= 0 ? 1e-4 : -1e-4;

            // Compute foot 3D ground coordinate (Xf, Zf)
            double dvF = Math.Max(prevFootV, vHoriz + 8.0) - cy;
            double dyF = -dvF * cosP - f * sinP;
            double Xf = 0, Zf = 5.0;
            if (dyF < -1e-4)
            {
                double tgF = -hCam / dyF;
                Xf = tgF * (prevFootU - cx);
                Zf = tgF * (-dvF * sinP + f * cosP);
                if (Zf < 0.8) Zf = 0.8;
            }

            Array.Clear(shdRaw, 0, shdRaw.Length);

            // Exact 3D ground-plane shadow projection (mirrors auto_3d_shadow_pass.mjs)
            for (int v = 0; v < PH; v++)
            {
                double dv = v - cy;
                double dy = -dv * cosP - f * sinP;
                if (dy >= -1e-4) continue;
                double tg = -hCam / dy;
                double Zg = tg * (-dv * sinP + f * cosP);
                if (Zg <= 0.2 || Zg > 60.0) continue;

                int row = v * PW;
                for (int u = 0; u < PW; u++)
                {
                    double Xg = tg * (u - cx);
                    double tHit = ((Xf - Xg) * nx + (Zf - Zg) * nz) / denom;
                    if (tHit < 0.0 || tHit > 16.0) continue;

                    double Xh = Xg + tHit * rx;
                    double Yh = tHit * ry;
                    double Zh = Zg + tHit * rz;
                    if (Zh <= 0.15) continue;

                    double yCam = Yh - hCam;
                    double yProj = yCam * cosP + Zh * sinP;
                    double zProj = -yCam * sinP + Zh * cosP;
                    if (zProj <= 0.1) continue;

                    double uSrc = cx + f * (Xh / zProj);
                    double vSrc = cy - f * (yProj / zProj);
                    int iu = (int)Math.Round(uSrc);
                    int iv = (int)Math.Round(vSrc);
                    if (iu >= 0 && iu < PW && iv >= 0 && iv < PH)
                    {
                        float a = prevAlpha[iv * PW + iu];
                        if (a > 0.05f)
                        {
                            double distFade = Math.Exp(-tHit * 0.14);
                            shdRaw[row + u] = (float)(a * distFade);
                        }
                    }
                }
            }

            // Fast separable blur matching shadowSoftness
            int rad = Math.Max(0, Math.Min(9, (int)Math.Round(softness * 0.75)));
            if (rad > 0) BoxBlurPreview(shdRaw, shdTmp, PW, PH, rad);

            // Composite Studio Court + Perspective Grid + Horizon + 3D Shadow + Real FG
            int vHorizInt = Math.Max(0, Math.Min(PH - 1, (int)Math.Round(vHoriz)));
            for (int y = 0; y < PH; y++)
            {
                double tBg = (double)y / PH;
                double br, bg, bb;
                if (y < vHorizInt)
                {
                    // Dark studio backdrop above horizon
                    double k = (double)y / Math.Max(1, vHorizInt);
                    br = 18 + k * 14;
                    bg = 23 + k * 18;
                    bb = 36 + k * 24;
                }
                else
                {
                    // Lit court floor below horizon so shadow is clearly readable
                    double k = (double)(y - vHorizInt) / Math.Max(1, PH - vHorizInt);
                    br = 54 + k * 34;
                    bg = 64 + k * 38;
                    bb = 80 + k * 42;
                }

                // Perspective grid lines below horizon
                double dv = y - cy;
                double dy = -dv * cosP - f * sinP;
                bool isZGrid = false;
                double tg = 0, Zg = 0;
                if (y >= vHorizInt && dy < -1e-4)
                {
                    tg = -hCam / dy;
                    Zg = tg * (-dv * sinP + f * cosP);
                    double zFrac = Math.Abs(Zg - Math.Round(Zg));
                    if (Zg > 0.5 && Zg < 22.0 && zFrac < 0.035) isZGrid = true;
                }

                int row = y * PW;
                for (int x = 0; x < PW; x++)
                {
                    double r = br, g = bg, b = bb;
                    if (y >= vHorizInt && dy < -1e-4 && Zg > 0.5 && Zg < 22.0)
                    {
                        double Xg = tg * (x - cx);
                        double xFrac = Math.Abs(Xg - Math.Round(Xg));
                        if (isZGrid || (Math.Abs(Xg) < 6.0 && xFrac < 0.025))
                        {
                            r += 14; g += 18; b += 26;
                        }
                    }

                    // Dashed blue Horizon line
                    if (y == vHorizInt && ((x / 5) % 2 == 0))
                    {
                        r = 59; g = 130; b = 246;
                    }

                    // Apply 3D Shadow
                    float sVal = shdRaw[row + x];
                    if (sVal > 0.001f)
                    {
                        double dark = Math.Min(0.95, sVal * strength * 1.15);
                        r *= (1.0 - dark);
                        g *= (1.0 - dark);
                        b *= (1.0 - dark * 0.92);
                    }

                    // Composite FG on top
                    int idx4 = (row + x) * 4;
                    float fa = prevAlpha[row + x];
                    if (fa > 0.01f)
                    {
                        double inv = 1.0 - fa;
                        b = prevFgBgra[idx4 + 0] * fa + b * inv;
                        g = prevFgBgra[idx4 + 1] * fa + g * inv;
                        r = prevFgBgra[idx4 + 2] * fa + r * inv;
                    }

                    // Foot contact anchor dot
                    double ddx = x - prevFootU, ddy = y - prevFootV;
                    if (ddx * ddx + ddy * ddy <= 6.5)
                    {
                        r = 56; g = 189; b = 248;
                    }

                    prevOutBgra[idx4 + 0] = (byte)Math.Max(0, Math.Min(255, b));
                    prevOutBgra[idx4 + 1] = (byte)Math.Max(0, Math.Min(255, g));
                    prevOutBgra[idx4 + 2] = (byte)Math.Max(0, Math.Min(255, r));
                    prevOutBgra[idx4 + 3] = 255;
                }
            }

            shdPreviewBmp.WritePixels(new Int32Rect(0, 0, PW, PH), prevOutBgra, PW * 4, 0);
        }

        private void BoxBlurPreview(float[] data, float[] tmp, int w, int h, int r)
        {
            float inv = 1.0f / (2 * r + 1);
            for (int p = 0; p < 2; p++)
            {
                for (int y = 0; y < h; y++)
                {
                    int row = y * w;
                    float sum = data[row] * (r + 1);
                    for (int x = 1; x <= r; x++) sum += data[row + Math.Min(x, w - 1)];
                    for (int x = 0; x < w; x++)
                    {
                        tmp[row + x] = sum * inv;
                        sum += data[row + Math.Min(w - 1, x + r + 1)] - data[row + Math.Max(0, x - r)];
                    }
                }
                for (int x = 0; x < w; x++)
                {
                    float sum = tmp[x] * (r + 1);
                    for (int y = 1; y <= r; y++) sum += tmp[Math.Min(y, h - 1) * w + x];
                    for (int y = 0; y < h; y++)
                    {
                        data[y * w + x] = sum * inv;
                        sum += tmp[Math.Min(h - 1, y + r + 1) * w + x] - tmp[Math.Max(0, y - r) * w + x];
                    }
                }
            }
        }

        // ==================== NORMAL & DEPTH RUNNERS ====================
        private async Task RunLocalNormalDepthAsync(bool test16)
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }

            if (!IsValidLocalEngineDir(localEngineDir))
                localEngineDir = DetectLocalEngineDir();
            if (!IsValidLocalEngineDir(localEngineDir))
            {
                MessageBox.Show("未找到本地离线引擎 (local_normal_depth\\.venv\\Scripts\\python.exe 与 run_local_passes.py)。\n请点击上方“更改引擎目录...”指定 local_normal_depth 文件夹，或切换到 RunningHub 模式。", "本地引擎未就绪");
                return;
            }

            string inputPath = txtLocalIn.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(inputPath) || (!File.Exists(inputPath) && !Directory.Exists(inputPath)))
            {
                MessageBox.Show("请先选择或拖入黑底视频 (.mov / .mp4) 或包含视频的文件夹。", "缺少输入");
                return;
            }

            string mode = "both";
            if (rbLocalNorm.IsChecked == true) mode = "normal";
            else if (rbLocalDep.IsChecked == true) mode = "depth";

            string offload = "model";
            if (rbOffloadSeq.IsChecked == true) offload = "sequential";
            else if (rbOffloadNone.IsChecked == true) offload = "none";

            int normRes;
            if (!int.TryParse(txtLocalNormRes.Text.Trim(), out normRes) || normRes < 256) normRes = 1024;
            int depRes;
            if (!int.TryParse(txtLocalDepRes.Text.Trim(), out depRes) || depRes < 256) depRes = 1920;
            double fps;
            if (!double.TryParse(txtLocalFps.Text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out fps) || fps < 0) fps = 0;
            int maxLen = -1;
            if (test16) maxLen = 16;
            else if (!int.TryParse(txtLocalMaxLen.Text.Trim(), out maxLen)) maxLen = -1;

            string pyExe = System.IO.Path.Combine(localEngineDir, ".venv", "Scripts", "python.exe");
            string scriptPath = System.IO.Path.Combine(localEngineDir, "run_local_passes.py");

            StringBuilder sb = new StringBuilder();
            sb.Append("-X utf8 -u ").Append(Quote(scriptPath)).Append(" ").Append(Quote(inputPath));
            sb.Append(" --mode ").Append(mode);
            sb.Append(" --normal-res ").Append(normRes);
            sb.Append(" --depth-res ").Append(depRes);
            sb.Append(" --cpu-offload ").Append(offload);
            if (fps > 0) sb.AppendFormat(CultureInfo.InvariantCulture, " --fps {0:0.###}", fps);
            if (maxLen > 0) sb.Append(" --max-len ").Append(maxLen);
            if (chkLocalOverwrite.IsChecked == true) sb.Append(" --overwrite");

            string outDir = txtLocalOut.Text.Trim().Trim('"');
            if (!string.IsNullOrEmpty(outDir))
            {
                sb.Append(" --out-dir ").Append(Quote(outDir));
                lastOutputPath = outDir;
            }
            else
            {
                string baseDir = File.Exists(inputPath) ? System.IO.Path.GetDirectoryName(inputPath) : inputPath.TrimEnd('\\', '/');
                lastOutputPath = System.IO.Path.Combine(baseDir, "_local_passes_10bit");
            }

            string label = test16
                ? ("本地 GPU 快速试跑 (前16帧 · " + mode + ")")
                : ("本地 GPU 提取 10-bit ProRes 4444 (" + mode + ")");
            int code = await RunProcessAsync(pyExe, sb.ToString(), label, localEngineDir);
            if (code == 0) TriggerNdPreviewReload(false);
        }

        private async Task RunNormalDepthExtractAsync(bool localOnly)
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string inDir = txtNdInDir.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(inDir) || !Directory.Exists(inDir))
            {
                MessageBox.Show("请先选择或拖入前景 PNG 序列或视频目录。", "缺少输入");
                return;
            }
            string script = System.IO.Path.Combine(coreDir, "runninghub_batch_api_v2_png.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            StringBuilder sb = new StringBuilder();
            sb.Append(Quote(script)).Append(" ");
            if (localOnly) sb.Append("--local-only ");
            sb.Append(Quote(inDir));

            string outDir = txtNdOutDir.Text.Trim().Trim('"');
            if (!string.IsNullOrEmpty(outDir))
            {
                sb.Append(" --out-dir ").Append(Quote(outDir));
                lastOutputPath = outDir;
            }
            else
            {
                lastOutputPath = inDir;
            }

            string only = txtNdOnly.Text.Trim();
            if (!string.IsNullOrEmpty(only)) sb.Append(" --only ").Append(Quote(only));

            string label = localOnly ? "本地批量转 RunningHub 黑底 MP4" : "RunningHub 全自动提取 Normal + Depth";
            await RunProcessAsync("node", sb.ToString(), label);
        }

        private async Task RunNormalEnhanceAsync()
        {
            if (isRunning) { MessageBox.Show("当前已有任务正在运行。", "提示"); return; }
            string normMov = txtEnhNormal.Text.Trim().Trim('"');
            string fgDir = txtEnhFg.Text.Trim().Trim('"');
            if (string.IsNullOrEmpty(normMov) || !File.Exists(normMov))
            {
                MessageBox.Show("请先选择或拖入原始法线视频 (*_normal.mov)。", "缺少输入");
                return;
            }
            if (string.IsNullOrEmpty(fgDir) || !Directory.Exists(fgDir))
            {
                MessageBox.Show("请先选择或拖入对应 4K 实拍前景 PNG 序列目录。", "缺少输入");
                return;
            }
            string script = System.IO.Path.Combine(coreDir, "enhance_normal_detail.mjs");
            if (!File.Exists(script)) { MessageBox.Show("找不到核心脚本: " + script, "错误"); return; }

            lastOutputPath = System.IO.Path.GetDirectoryName(normMov);
            string args = string.Format(CultureInfo.InvariantCulture,
                "{0} --normal {1} --fg {2} --sharpen {3:0.00} --bump {4:0.0} --logocap {5:0.000}",
                Quote(script), Quote(normMov), Quote(fgDir),
                sldEnhSharpen.Value, sldEnhBump.Value, sldEnhLogo.Value);
            await RunProcessAsync("node", args, "10-bit 法线微纹理增强");
        }

        // ==================== LIVE CONTACT AO PREVIEW ====================
        private void InitDefaultAoSilhouette()
        {
            double unusedFootU;
            BuildDefaultSilhouette(aoFgBgra, aoAlpha, out unusedFootU, out aoFootV, out aoFgMinY);
            if (txtAoPrevInfo != null) txtAoPrevInfo.Text = "默认站姿人物 · 拖入前景可看实拍帧";
        }

        private void TryLoadAoPreviewFromPath(string rawPath)
        {
            string p = (rawPath ?? "").Trim().Trim('"');
            aoPngList.Clear();
            aoPngIdx = 0;

            if (!string.IsNullOrEmpty(p) && File.Exists(p) && p.EndsWith(".png", StringComparison.OrdinalIgnoreCase))
            {
                aoPngList.Add(p);
                LoadPngIntoAoPreview(p);
                RenderAoPreview();
                return;
            }

            if (string.IsNullOrEmpty(p) || !Directory.Exists(p))
            {
                InitDefaultAoSilhouette();
                RenderAoPreview();
                return;
            }

            try
            {
                string[] direct = Directory.GetFiles(p, "*.png");
                if (direct.Length > 0)
                {
                    Array.Sort(direct, StringComparer.OrdinalIgnoreCase);
                    aoPngList.AddRange(direct);
                }
                else
                {
                    foreach (string sub in Directory.GetDirectories(p))
                    {
                        string name = System.IO.Path.GetFileName(sub);
                        if (name.StartsWith("_") || name.Equals("temp", StringComparison.OrdinalIgnoreCase)) continue;
                        string[] subPngs = Directory.GetFiles(sub, "*.png");
                        if (subPngs.Length > 0)
                        {
                            Array.Sort(subPngs, StringComparer.OrdinalIgnoreCase);
                            aoPngList.AddRange(subPngs);
                            break;
                        }
                    }
                }

                if (aoPngList.Count > 0)
                {
                    aoPngIdx = aoPngList.Count / 2;
                    LoadPngIntoAoPreview(aoPngList[aoPngIdx]);
                    RenderAoPreview();
                }
                else
                {
                    InitDefaultAoSilhouette();
                    RenderAoPreview();
                }
            }
            catch
            {
                InitDefaultAoSilhouette();
                RenderAoPreview();
            }
        }

        private void CycleAoPreviewFrame()
        {
            if (aoPngList.Count == 0)
            {
                TryLoadAoPreviewFromPath(rbAo3d.IsChecked == true ? txtAoFg.Text : txtAo2dInput.Text);
                return;
            }
            int step = Math.Max(1, aoPngList.Count / 8);
            aoPngIdx = (aoPngIdx + step) % aoPngList.Count;
            LoadPngIntoAoPreview(aoPngList[aoPngIdx]);
            RenderAoPreview();
        }

        private void LoadPngIntoAoPreview(string pngPath)
        {
            BitmapImage src = new BitmapImage();
            src.BeginInit();
            src.CacheOption = BitmapCacheOption.OnLoad;
            src.UriSource = new Uri(pngPath, UriKind.Absolute);
            src.DecodePixelHeight = PH;
            src.EndInit();
            src.Freeze();

            FormatConvertedBitmap conv = new FormatConvertedBitmap(src, PixelFormats.Bgra32, null, 0);
            int sw = conv.PixelWidth;
            int sh = conv.PixelHeight;
            byte[] srcPix = new byte[sw * sh * 4];
            conv.CopyPixels(srcPix, sw * 4, 0);

            Array.Clear(aoFgBgra, 0, aoFgBgra.Length);
            Array.Clear(aoAlpha, 0, aoAlpha.Length);

            double scale = Math.Min((double)PW / sw, (double)PH / sh);
            int dw = Math.Max(1, (int)Math.Round(sw * scale));
            int dh = Math.Max(1, (int)Math.Round(sh * scale));
            int ox = (PW - dw) / 2;
            int oy = (PH - dh) / 2;

            int maxFootY = 0;
            int minFgY = PH;
            for (int y = 0; y < dh; y++)
            {
                int sy = Math.Min(sh - 1, (int)(y / scale));
                int dy = oy + y;
                if (dy < 0 || dy >= PH) continue;
                for (int x = 0; x < dw; x++)
                {
                    int sx = Math.Min(sw - 1, (int)(x / scale));
                    int dx = ox + x;
                    if (dx < 0 || dx >= PW) continue;

                    int si = (sy * sw + sx) * 4;
                    int di = dy * PW + dx;
                    byte a = srcPix[si + 3];
                    aoFgBgra[di * 4 + 0] = srcPix[si + 0];
                    aoFgBgra[di * 4 + 1] = srcPix[si + 1];
                    aoFgBgra[di * 4 + 2] = srcPix[si + 2];
                    aoFgBgra[di * 4 + 3] = a;
                    aoAlpha[di] = a / 255.0f;
                    if (a > 110)
                    {
                        if (dy > maxFootY) maxFootY = dy;
                        if (dy < minFgY) minFgY = dy;
                    }
                }
            }
            aoFootV = maxFootY > 10 ? maxFootY : PH * 0.84;
            aoFgMinY = minFgY < maxFootY ? minFgY : (int)(PH * 0.25);
            if (txtAoPrevInfo != null)
                txtAoPrevInfo.Text = string.Format("实拍帧 {0}/{1} · {2}", aoPngIdx + 1, aoPngList.Count, System.IO.Path.GetFileName(pngPath));
        }

        private void RenderAoPreview()
        {
            if (imgAoPreview == null || sldAoPrevStrength == null) return;
            if (aoPreviewBmp == null)
            {
                aoPreviewBmp = new WriteableBitmap(PW, PH, 96, 96, PixelFormats.Bgra32, null);
                imgAoPreview.Source = aoPreviewBmp;
            }

            double strength = sldAoPrevStrength.Value;
            double radScale = sldAoPrevRadius != null ? sldAoPrevRadius.Value : 1.0;
            Array.Clear(aoMask, 0, aoMask.Length);
            Array.Clear(aoMaskWide, 0, aoMaskWide.Length);

            // Detect ground-contact pixels across perspective foot support band (handles staggered front/back feet)
            int fgH = Math.Max(40, (int)Math.Round(aoFootV) - aoFgMinY);
            int bandH = Math.Max(14, Math.Min(34, (int)Math.Round(fgH * 0.14)));
            int footBandTop = Math.Max(0, (int)Math.Round(aoFootV) - bandH);
            int footBandBot = Math.Min(PH - 1, (int)Math.Round(aoFootV) + 1);
            for (int x = 0; x < PW; x++)
            {
                int lowestY = -1;
                for (int y = footBandBot; y >= footBandTop; y--)
                {
                    if (aoAlpha[y * PW + x] > 0.35f)
                    {
                        lowestY = y;
                        break;
                    }
                }
                if (lowestY >= 0)
                {
                    // Depth-perspective weighting: slightly softer for rear-foot higher Y
                    double yDist = Math.Max(0.0, aoFootV - lowestY);
                    float plantW = (float)Math.Max(0.45, 1.0 - (yDist / (bandH + 6.0)) * 0.55);
                    for (int dy = -1; dy <= 3; dy++)
                    {
                        int yy = lowestY + dy;
                        if (yy >= 0 && yy < PH)
                        {
                            float wTight = (dy <= 1 ? 1.0f : 0.65f) * plantW;
                            aoMask[yy * PW + x] = Math.Max(aoMask[yy * PW + x], wTight);
                            aoMaskWide[yy * PW + x] = Math.Max(aoMaskWide[yy * PW + x], plantW);
                        }
                    }
                }
            }

            // Tight core AO blur + wider soft ambient falloff scaled by radius slider
            int rTight = Math.Max(1, Math.Min(5, (int)Math.Round(2.0 * radScale)));
            int rWide = Math.Max(3, Math.Min(14, (int)Math.Round(7.0 * radScale)));
            BoxBlurPreview(aoMask, aoTmp, PW, PH, rTight);
            BoxBlurPreview(aoMaskWide, aoTmp, PW, PH, rWide);

            int horizonY = (int)Math.Round(PH * 0.56);
            for (int y = 0; y < PH; y++)
            {
                double br, bg, bb;
                if (aoPurePassView)
                {
                    br = 242; bg = 244; bb = 248;
                }
                else if (y < horizonY)
                {
                    double k = (double)y / Math.Max(1, horizonY);
                    br = 18 + k * 14;
                    bg = 21 + k * 16;
                    bb = 34 + k * 24;
                }
                else
                {
                    // Bright studio floor so tight Contact AO reads unmistakably
                    double k = (double)(y - horizonY) / Math.Max(1, PH - horizonY);
                    br = 68 + k * 42;
                    bg = 74 + k * 44;
                    bb = 90 + k * 48;
                }

                int row = y * PW;
                for (int x = 0; x < PW; x++)
                {
                    double r = br, g = bg, b = bb;

                    // Subtle violet ground line at horizon (composite mode)
                    if (!aoPurePassView && y == horizonY && ((x / 6) % 2 == 0))
                    {
                        r = 139; g = 92; b = 246;
                    }

                    // 2-tier Contact AO darkening (tight dark core + soft ambient halo)
                    double aoVal = Math.Min(1.0, aoMask[row + x] * 1.55 + aoMaskWide[row + x] * 0.65) * strength;
                    if (aoVal > 0.005)
                    {
                        double dark = Math.Min(0.96, aoVal);
                        r *= (1.0 - dark);
                        g *= (1.0 - dark);
                        b *= (1.0 - (aoPurePassView ? dark : dark * 0.94));
                    }

                    int idx4 = (row + x) * 4;
                    if (!aoPurePassView)
                    {
                        // Composite FG on top
                        float fa = aoAlpha[row + x];
                        if (fa > 0.01f)
                        {
                            double inv = 1.0 - fa;
                            b = aoFgBgra[idx4 + 0] * fa + b * inv;
                            g = aoFgBgra[idx4 + 1] * fa + g * inv;
                            r = aoFgBgra[idx4 + 2] * fa + r * inv;
                        }
                    }
                    else
                    {
                        // Faint silhouette outline tint in Pure AO pass view for spatial orientation
                        float fa = aoAlpha[row + x];
                        if (fa > 0.25f)
                        {
                            r = r * 0.88 + 139 * 0.12;
                            g = g * 0.88 + 92 * 0.12;
                            b = b * 0.88 + 246 * 0.12;
                        }
                    }

                    aoOutBgra[idx4 + 0] = (byte)Math.Max(0, Math.Min(255, b));
                    aoOutBgra[idx4 + 1] = (byte)Math.Max(0, Math.Min(255, g));
                    aoOutBgra[idx4 + 2] = (byte)Math.Max(0, Math.Min(255, r));
                    aoOutBgra[idx4 + 3] = 255;
                }
            }

            aoPreviewBmp.WritePixels(new Int32Rect(0, 0, PW, PH), aoOutBgra, PW * 4, 0);
        }

        // ==================== LIVE NORMAL & DEPTH PREVIEW ====================
        private void WireNdPreviewDrop(Border target)
        {
            if (target == null) return;
            target.PreviewDragOver += (s, e) =>
            {
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    e.Effects = DragDropEffects.Copy;
                    e.Handled = true;
                    target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#F59E0B"));
                }
            };
            target.PreviewDragLeave += (s, e) =>
            {
                target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2A3650"));
            };
            target.PreviewDrop += (s, e) =>
            {
                target.BorderBrush = new SolidColorBrush((Color)ColorConverter.ConvertFromString("#2A3650"));
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                {
                    string[] files = (string[])e.Data.GetData(DataFormats.FileDrop);
                    if (files != null && files.Length > 0)
                    {
                        string dropped = files[0];
                        if (rbNdLocal.IsChecked == true) txtLocalIn.Text = dropped;
                        else if (rbNdExtract.IsChecked == true) txtNdInDir.Text = dropped;
                        else
                        {
                            if (File.Exists(dropped) && IsVideoFile(dropped)) txtEnhNormal.Text = dropped;
                            else txtEnhFg.Text = dropped;
                        }
                        e.Handled = true;
                    }
                }
            };
        }

        private static bool IsVideoFile(string path)
        {
            string ext = System.IO.Path.GetExtension(path ?? "").ToLowerInvariant();
            return ext == ".mov" || ext == ".mp4" || ext == ".mkv" || ext == ".avi" || ext == ".webm";
        }

        private void InitDefaultNdPreview()
        {
            ndHasRealNormal = false;
            ndHasRealDepth = false;
            Array.Clear(ndFgBgra, 0, ndFgBgra.Length);
            Array.Clear(ndFgAlpha, 0, ndFgAlpha.Length);
            Array.Clear(ndFgLuma, 0, ndFgLuma.Length);
            Array.Clear(ndDepth, 0, ndDepth.Length);

            // Procedural 3D basketball player + textured ball with true unit normals & Z-depth
            for (int y = 0; y < PH; y++)
            {
                double ny = (double)y / PH;
                for (int x = 0; x < PW; x++)
                {
                    double nx = (double)x / PW;
                    int idx = y * PW + x;

                    double vx = 0.0, vy = 0.0, vz = 1.0;
                    double depth = 0.06 + (ny > 0.56 ? (ny - 0.56) * 0.45 : 0.0);
                    double alpha = 0.0;
                    double luma = 0.08;
                    byte cr = 24, cg = 28, cb = 38;

                    // Helper: keep nearest surface (highest depth)
                    // 1. Head ellipsoid
                    double hx = (nx - 0.50) / 0.074, hy = (ny - 0.28) / 0.056;
                    double h2 = hx * hx + hy * hy;
                    if (h2 <= 1.0)
                    {
                        double hz = Math.Sqrt(Math.Max(0.02, 1.0 - h2));
                        double d = 0.66 + hz * 0.14;
                        if (d > depth)
                        {
                            depth = d; vx = hx; vy = -hy; vz = hz; alpha = 1.0;
                            cr = 216; cg = 186; cb = 162; luma = 0.72;
                        }
                    }

                    // 2. Torso / Jersey cylinder + realistic cloth folds + subtle chest print
                    if (ny >= 0.34 && ny <= 0.59)
                    {
                        double halfW = 0.125 - (ny - 0.34) * 0.10;
                        double tx = (nx - 0.50) / Math.Max(0.02, halfW);
                        if (Math.Abs(tx) <= 1.0)
                        {
                            double tz = Math.Sqrt(Math.Max(0.04, 1.0 - tx * tx));
                            double fold = Math.Sin((ny * 28.0 + tx * 3.4) * Math.PI) * 0.16
                                        + Math.Sin((ny * 52.0 - tx * 5.2) * Math.PI) * 0.07;
                            double d = 0.62 + tz * 0.16;
                            if (d > depth)
                            {
                                depth = d;
                                vx = tx * 0.88 + fold * 0.5;
                                vy = (0.46 - ny) * 0.55 + fold * 0.8;
                                vz = Math.Max(0.2, tz);
                                alpha = 1.0;
                                double shade = 0.38 + fold * 0.45;
                                // High-contrast chest logo stripe (tests Logo Cap slider!)
                                bool isLogo = ny >= 0.41 && ny <= 0.47 && Math.Abs(nx - 0.50) < 0.055;
                                if (isLogo) { cr = 235; cg = 238; cb = 244; luma = 0.92; }
                                else { cr = (byte)(44 + shade * 45); cg = (byte)(62 + shade * 55); cb = (byte)(96 + shade * 65); luma = Math.Max(0.05, Math.Min(0.95, shade)); }
                            }
                        }
                    }

                    // 3. Arms
                    if (ny >= 0.36 && ny <= 0.57)
                    {
                        double axL = (nx - 0.345) / 0.036;
                        if (Math.Abs(axL) <= 1.0)
                        {
                            double az = Math.Sqrt(Math.Max(0.04, 1.0 - axL * axL));
                            double d = 0.60 + az * 0.10;
                            if (d > depth)
                            {
                                depth = d; vx = axL; vy = 0.05; vz = az; alpha = 1.0;
                                cr = 188; cg = 156; cb = 132; luma = 0.58;
                            }
                        }
                        double axR = (nx - 0.655) / 0.036;
                        if (Math.Abs(axR) <= 1.0)
                        {
                            double az = Math.Sqrt(Math.Max(0.04, 1.0 - axR * axR));
                            double d = 0.68 + az * 0.10;
                            if (d > depth)
                            {
                                depth = d; vx = axR; vy = 0.08; vz = az; alpha = 1.0;
                                cr = 188; cg = 156; cb = 132; luma = 0.58;
                            }
                        }
                    }

                    // 4. Legs + Shoes
                    if (ny >= 0.58 && ny <= 0.85)
                    {
                        double t = (ny - 0.58) / 0.27;
                        double lxC = 0.45 - t * 0.024, rxC = 0.55 + t * 0.024;
                        double legW = 0.046 - t * 0.010;
                        double lx = (nx - lxC) / legW, rx = (nx - rxC) / legW;
                        double u = Math.Abs(lx) <= 1.0 ? lx : (Math.Abs(rx) <= 1.0 ? rx : 2.0);
                        if (u <= 1.0)
                        {
                            double lz = Math.Sqrt(Math.Max(0.04, 1.0 - u * u));
                            double d = 0.58 + lz * 0.12 + (Math.Abs(rx) <= 1.0 ? 0.04 : 0.0);
                            if (d > depth)
                            {
                                depth = d; vx = u; vy = Math.Sin(ny * 45.0) * 0.12; vz = lz; alpha = 1.0;
                                if (ny > 0.80) { cr = 228; cg = 232; cb = 238; luma = 0.82; }
                                else { cr = 46; cg = 54; cb = 70; luma = 0.28 + Math.Sin(ny * 45.0) * 0.06; }
                            }
                        }
                    }

                    // 5. Foreground Basketball (nearest sphere, rich seams!)
                    double bx = (nx - 0.67) / 0.095, by = (ny - 0.54) / 0.062;
                    double b2 = bx * bx + by * by;
                    if (b2 <= 1.0)
                    {
                        double bz = Math.Sqrt(Math.Max(0.02, 1.0 - b2));
                        double d = 0.82 + bz * 0.16;
                        if (d > depth)
                        {
                            bool seam = Math.Abs(bx) < 0.06 || Math.Abs(by) < 0.07 || Math.Abs(bx * bx - 0.35) < 0.05;
                            depth = d; vx = bx; vy = -by; vz = bz; alpha = 1.0;
                            if (seam) { cr = 48; cg = 32; cb = 24; luma = 0.22; }
                            else { cr = 212; cg = 104; cb = 46; luma = 0.62 + Math.Sin(bx * 18.0) * 0.04; }
                        }
                    }

                    double len = Math.Sqrt(vx * vx + vy * vy + vz * vz);
                    if (len < 1e-6) len = 1.0;
                    ndNormX[idx] = (float)(vx / len);
                    ndNormY[idx] = (float)(vy / len);
                    ndNormZ[idx] = (float)(vz / len);
                    ndDepth[idx] = (float)Math.Max(0.0, Math.Min(1.0, depth));
                    ndFgAlpha[idx] = (float)alpha;
                    ndFgLuma[idx] = (float)luma;
                    ndFgBgra[idx * 4 + 0] = cb;
                    ndFgBgra[idx * 4 + 1] = cg;
                    ndFgBgra[idx * 4 + 2] = cr;
                    ndFgBgra[idx * 4 + 3] = (byte)(alpha * 255.0);
                }
            }
            if (txtNdPrevInfo != null) txtNdPrevInfo.Text = "默认 3D 体积预览 · 拖入视频或序列";
        }

        private void TriggerNdPreviewReload(bool resetFrameStep)
        {
            if (resetFrameStep) ndFrameStep = 0;
            int gen = ++ndLoadGen;
            int modeIdx = rbNdLocal.IsChecked == true ? 0 : (rbNdExtract.IsChecked == true ? 1 : 2);
            string pLocalIn = (txtLocalIn != null ? txtLocalIn.Text : "").Trim().Trim('"');
            string pLocalOut = (txtLocalOut != null ? txtLocalOut.Text : "").Trim().Trim('"');
            string pNdIn = (txtNdInDir != null ? txtNdInDir.Text : "").Trim().Trim('"');
            string pNdOut = (txtNdOutDir != null ? txtNdOutDir.Text : "").Trim().Trim('"');
            string pEnhNorm = (txtEnhNormal != null ? txtEnhNormal.Text : "").Trim().Trim('"');
            string pEnhFg = (txtEnhFg != null ? txtEnhFg.Text : "").Trim().Trim('"');
            int step = ndFrameStep;

            Task.Run(() => LoadNdPreviewWorker(gen, modeIdx, pLocalIn, pLocalOut, pNdIn, pNdOut, pEnhNorm, pEnhFg, step));
        }

        private void LoadNdPreviewWorker(int gen, int modeIdx, string pLocalIn, string pLocalOut, string pNdIn, string pNdOut, string pEnhNorm, string pEnhFg, int step)
        {
            double[] fracs = new double[] { 0.35, 0.50, 0.65, 0.80, 0.15, 0.25, 0.90 };
            double frac = fracs[step % fracs.Length];

            try
            {
                byte[] fgPix = null;
                byte[] normPix = null;
                byte[] depthPix = null;
                string label = "";

                if (modeIdx == 0) // Local GPU
                {
                    string vid = FindFirstVideoPath(pLocalIn);
                    if (string.IsNullOrEmpty(vid))
                    {
                        win.Dispatcher.BeginInvoke(new Action(() => { if (gen == ndLoadGen) { InitDefaultNdPreview(); RenderNdPreview(); } }));
                        return;
                    }
                    string stem = System.IO.Path.GetFileNameWithoutExtension(vid).Replace("_RH", "");
                    string baseDir = File.Exists(pLocalIn) ? System.IO.Path.GetDirectoryName(pLocalIn) : pLocalIn.TrimEnd('\\', '/');
                    string outDir = !string.IsNullOrEmpty(pLocalOut) ? pLocalOut : System.IO.Path.Combine(baseDir, "_local_passes_10bit");

                    string realNorm = FindCompanionPass(outDir, baseDir, stem, "_normal.mov");
                    string realDep = FindCompanionPass(outDir, baseDir, stem, "_depth.mov");

                    fgPix = DecodeVideoFrameBgra(vid, frac);
                    if (!string.IsNullOrEmpty(realNorm)) normPix = DecodeVideoFrameBgra(realNorm, frac);
                    if (!string.IsNullOrEmpty(realDep)) depthPix = DecodeVideoFrameBgra(realDep, frac);

                    string tag = (normPix != null || depthPix != null) ? "真实通道" : "实拍估算";
                    label = string.Format("{0} · {1} ({2}%)", tag, System.IO.Path.GetFileName(vid), (int)Math.Round(frac * 100));
                }
                else if (modeIdx == 1) // RunningHub
                {
                    string pngPath = FindSteppedPngInDir(pNdIn, step);
                    if (!string.IsNullOrEmpty(pngPath))
                    {
                        fgPix = DecodeImageToBgraSync(pngPath);
                        string shotName = System.IO.Path.GetFileName(System.IO.Path.GetDirectoryName(pngPath));
                        string outRoot = !string.IsNullOrEmpty(pNdOut) ? pNdOut : pNdIn;
                        string rhMovDir = System.IO.Path.Combine(outRoot, "_03_RunningHub下载_MOV");
                        string realNorm = FindCompanionPass(rhMovDir, outRoot, shotName, "_normal.mov");
                        string realDep = FindCompanionPass(rhMovDir, outRoot, shotName, "_depth.mov");
                        if (!string.IsNullOrEmpty(realNorm)) normPix = DecodeVideoFrameBgra(realNorm, frac);
                        if (!string.IsNullOrEmpty(realDep)) depthPix = DecodeVideoFrameBgra(realDep, frac);
                        label = string.Format("{0} · {1}", (normPix != null || depthPix != null) ? "真实通道" : "PNG估算", System.IO.Path.GetFileName(pngPath));
                    }
                    else
                    {
                        string vid = FindFirstVideoPath(pNdIn);
                        if (string.IsNullOrEmpty(vid))
                        {
                            win.Dispatcher.BeginInvoke(new Action(() => { if (gen == ndLoadGen) { InitDefaultNdPreview(); RenderNdPreview(); } }));
                            return;
                        }
                        fgPix = DecodeVideoFrameBgra(vid, frac);
                        label = string.Format("实拍估算 · {0} ({1}%)", System.IO.Path.GetFileName(vid), (int)Math.Round(frac * 100));
                    }
                }
                else // Mode 2: Normal Detail Enhancer
                {
                    bool hasNorm = !string.IsNullOrEmpty(pEnhNorm) && File.Exists(pEnhNorm);
                    bool hasFg = !string.IsNullOrEmpty(pEnhFg) && (Directory.Exists(pEnhFg) || File.Exists(pEnhFg));
                    if (!hasNorm && !hasFg)
                    {
                        win.Dispatcher.BeginInvoke(new Action(() => { if (gen == ndLoadGen) { InitDefaultNdPreview(); RenderNdPreview(); } }));
                        return;
                    }
                    if (hasNorm) normPix = DecodeVideoFrameBgra(pEnhNorm, frac);
                    if (hasFg)
                    {
                        string pngPath = File.Exists(pEnhFg) ? pEnhFg : FindSteppedPngInDir(pEnhFg, step);
                        if (!string.IsNullOrEmpty(pngPath)) fgPix = DecodeImageToBgraSync(pngPath);
                    }
                    string nm = hasNorm ? System.IO.Path.GetFileName(pEnhNorm) : System.IO.Path.GetFileName(pEnhFg.TrimEnd('\\', '/'));
                    label = string.Format("实时增强预览 · {0} ({1}%)", nm, (int)Math.Round(frac * 100));
                }

                if (gen != ndLoadGen) return;
                if (fgPix == null && normPix == null && depthPix == null)
                {
                    win.Dispatcher.BeginInvoke(new Action(() => { if (gen == ndLoadGen) { InitDefaultNdPreview(); RenderNdPreview(); } }));
                    return;
                }

                win.Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (gen != ndLoadGen) return;
                    ApplyDecodedNdFrame(fgPix, normPix, depthPix, label);
                    RenderNdPreview();
                }));
            }
            catch
            {
                win.Dispatcher.BeginInvoke(new Action(() => { if (gen == ndLoadGen) { InitDefaultNdPreview(); RenderNdPreview(); } }));
            }
        }

        private static string FindCompanionPass(string primaryDir, string fallbackDir, string stem, string suffix)
        {
            if (!string.IsNullOrEmpty(primaryDir) && Directory.Exists(primaryDir))
            {
                string p1 = System.IO.Path.Combine(primaryDir, stem + suffix);
                if (File.Exists(p1)) return p1;
            }
            if (!string.IsNullOrEmpty(fallbackDir) && Directory.Exists(fallbackDir))
            {
                string p2 = System.IO.Path.Combine(fallbackDir, stem + suffix);
                if (File.Exists(p2)) return p2;
            }
            return null;
        }

        private static string FindFirstVideoPath(string rawPath)
        {
            if (string.IsNullOrEmpty(rawPath)) return null;
            if (File.Exists(rawPath) && IsVideoFile(rawPath)) return rawPath;
            if (Directory.Exists(rawPath))
            {
                string[] files = Directory.GetFiles(rawPath);
                Array.Sort(files, StringComparer.OrdinalIgnoreCase);
                foreach (string f in files)
                {
                    if (!IsVideoFile(f)) continue;
                    string stem = System.IO.Path.GetFileNameWithoutExtension(f).ToLowerInvariant();
                    if (stem.EndsWith("_normal") || stem.EndsWith("_depth") || stem.EndsWith("_normal_sharp")) continue;
                    return f;
                }
                foreach (string f in files)
                    if (IsVideoFile(f)) return f;
            }
            return null;
        }

        private static string FindSteppedPngInDir(string dir, int step)
        {
            if (string.IsNullOrEmpty(dir)) return null;
            if (File.Exists(dir) && dir.EndsWith(".png", StringComparison.OrdinalIgnoreCase)) return dir;
            if (!Directory.Exists(dir)) return null;
            string[] pngs = Directory.GetFiles(dir, "*.png");
            if (pngs.Length == 0)
            {
                foreach (string sub in Directory.GetDirectories(dir))
                {
                    string name = System.IO.Path.GetFileName(sub);
                    if (name.StartsWith("_") || name.Equals("temp", StringComparison.OrdinalIgnoreCase)) continue;
                    string[] sp = Directory.GetFiles(sub, "*.png");
                    if (sp.Length > 0) { pngs = sp; break; }
                }
            }
            if (pngs.Length == 0) return null;
            Array.Sort(pngs, StringComparer.OrdinalIgnoreCase);
            double[] fracs = new double[] { 0.35, 0.50, 0.65, 0.80, 0.15, 0.25, 0.90 };
            int idx = Math.Max(0, Math.Min(pngs.Length - 1, (int)Math.Round(fracs[step % fracs.Length] * (pngs.Length - 1))));
            return pngs[idx];
        }

        private static double ProbeVideoDuration(string videoPath)
        {
            try
            {
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "ffprobe",
                    Arguments = string.Format("-v error -show_entries format=duration -of default=noprint_wrappers=1:nokey=1 \"{0}\"", videoPath),
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    string s = p.StandardOutput.ReadToEnd().Trim();
                    p.WaitForExit(3000);
                    double dur;
                    if (double.TryParse(s, NumberStyles.Float, CultureInfo.InvariantCulture, out dur) && dur > 0.05) return dur;
                }
            }
            catch { }
            return 0.0;
        }

        private static byte[] DecodeVideoFrameBgra(string videoPath, double frac)
        {
            double dur = ProbeVideoDuration(videoPath);
            double ss = dur > 0.2 ? Math.Max(0.0, Math.Min(dur - 0.08, dur * frac)) : 0.0;
            byte[] data = RunFfmpegFrameDecode(videoPath, ss);
            if (data == null && ss > 0.0) data = RunFfmpegFrameDecode(videoPath, 0.0);
            return data;
        }

        private static byte[] RunFfmpegFrameDecode(string videoPath, double ss)
        {
            int expected = PW * PH * 4;
            try
            {
                string ssOpt = ss > 0.01 ? string.Format(CultureInfo.InvariantCulture, "-ss {0:0.###} ", ss) : "";
                string args = string.Format(
                    "-v error {0}-i \"{1}\" -frames:v 1 -vf \"scale={2}:{3}:force_original_aspect_ratio=decrease,format=bgra,pad={2}:{3}:(ow-iw)/2:(oh-ih)/2:color=0x00000000\" -f rawvideo -pix_fmt bgra -",
                    ssOpt, videoPath, PW, PH);
                ProcessStartInfo psi = new ProcessStartInfo
                {
                    FileName = "ffmpeg",
                    Arguments = args,
                    UseShellExecute = false,
                    CreateNoWindow = true,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true
                };
                using (Process p = Process.Start(psi))
                {
                    byte[] buf = new byte[expected];
                    int readTotal = 0;
                    Stream st = p.StandardOutput.BaseStream;
                    while (readTotal < expected)
                    {
                        int n = st.Read(buf, readTotal, expected - readTotal);
                        if (n <= 0) break;
                        readTotal += n;
                    }
                    p.WaitForExit(5000);
                    return readTotal >= expected ? buf : null;
                }
            }
            catch { return null; }
        }

        private static byte[] DecodeImageToBgraSync(string imgPath)
        {
            try
            {
                BitmapImage src = new BitmapImage();
                src.BeginInit();
                src.CacheOption = BitmapCacheOption.OnLoad;
                src.UriSource = new Uri(imgPath, UriKind.Absolute);
                src.DecodePixelHeight = PH;
                src.EndInit();
                src.Freeze();

                FormatConvertedBitmap conv = new FormatConvertedBitmap(src, PixelFormats.Bgra32, null, 0);
                int sw = conv.PixelWidth;
                int sh = conv.PixelHeight;
                byte[] srcPix = new byte[sw * sh * 4];
                conv.CopyPixels(srcPix, sw * 4, 0);

                byte[] dst = new byte[PW * PH * 4];
                double scale = Math.Min((double)PW / sw, (double)PH / sh);
                int dw = Math.Max(1, (int)Math.Round(sw * scale));
                int dh = Math.Max(1, (int)Math.Round(sh * scale));
                int ox = (PW - dw) / 2;
                int oy = (PH - dh) / 2;

                for (int y = 0; y < dh; y++)
                {
                    int sy = Math.Min(sh - 1, (int)(y / scale));
                    int dy = oy + y;
                    if (dy < 0 || dy >= PH) continue;
                    for (int x = 0; x < dw; x++)
                    {
                        int sx = Math.Min(sw - 1, (int)(x / scale));
                        int dx = ox + x;
                        if (dx < 0 || dx >= PW) continue;
                        int si = (sy * sw + sx) * 4;
                        int di = (dy * PW + dx) * 4;
                        dst[di + 0] = srcPix[si + 0];
                        dst[di + 1] = srcPix[si + 1];
                        dst[di + 2] = srcPix[si + 2];
                        dst[di + 3] = srcPix[si + 3];
                    }
                }
                return dst;
            }
            catch { return null; }
        }

        private void ApplyDecodedNdFrame(byte[] fgPix, byte[] normPix, byte[] depthPix, string label)
        {
            ndHasRealNormal = normPix != null;
            ndHasRealDepth = depthPix != null;

            Array.Clear(ndFgBgra, 0, ndFgBgra.Length);
            Array.Clear(ndFgAlpha, 0, ndFgAlpha.Length);
            Array.Clear(ndFgLuma, 0, ndFgLuma.Length);

            if (fgPix != null)
            {
                Array.Copy(fgPix, ndFgBgra, ndFgBgra.Length);
                bool hasTransparent = false;
                for (int i = 0; i < PW * PH; i++)
                {
                    if (fgPix[i * 4 + 3] > 0 && fgPix[i * 4 + 3] < 245) { hasTransparent = true; break; }
                }
                for (int i = 0; i < PW * PH; i++)
                {
                    byte b = fgPix[i * 4 + 0], g = fgPix[i * 4 + 1], r = fgPix[i * 4 + 2], a = fgPix[i * 4 + 3];
                    float luma = (0.299f * r + 0.587f * g + 0.114f * b) / 255.0f;
                    ndFgLuma[i] = luma;
                    if (a == 0) ndFgAlpha[i] = 0.0f;
                    else if (hasTransparent) ndFgAlpha[i] = a / 255.0f;
                    else
                    {
                        // Black-bg MP4: treat near-black pixels as background
                        int maxC = Math.Max(r, Math.Max(g, b));
                        ndFgAlpha[i] = maxC > 14 ? 1.0f : (maxC > 6 ? (maxC - 6) / 8.0f : 0.0f);
                    }
                }
            }

            if (normPix != null)
            {
                for (int i = 0; i < PW * PH; i++)
                {
                    byte b = normPix[i * 4 + 0], g = normPix[i * 4 + 1], r = normPix[i * 4 + 2], a = normPix[i * 4 + 3];
                    if (a == 0)
                    {
                        ndNormX[i] = 0f; ndNormY[i] = 0f; ndNormZ[i] = 1f;
                    }
                    else
                    {
                        float vx = r / 127.5f - 1.0f;
                        float vy = g / 127.5f - 1.0f;
                        float vz = Math.Max(0.05f, b / 127.5f - 1.0f);
                        float len = (float)Math.Sqrt(vx * vx + vy * vy + vz * vz);
                        if (len < 1e-4f) { vx = 0f; vy = 0f; vz = 1f; len = 1f; }
                        ndNormX[i] = vx / len;
                        ndNormY[i] = vy / len;
                        ndNormZ[i] = vz / len;
                        if (fgPix == null)
                        {
                            // Derive fallback mask from non-black normal pixels
                            bool nonBg = (r > 12 || g > 12 || b > 12) && !(Math.Abs(r - 128) < 4 && Math.Abs(g - 128) < 4 && b > 250);
                            ndFgAlpha[i] = nonBg ? 1.0f : 0.0f;
                            ndFgBgra[i * 4 + 0] = 185; ndFgBgra[i * 4 + 1] = 192; ndFgBgra[i * 4 + 2] = 205; ndFgBgra[i * 4 + 3] = (byte)(nonBg ? 255 : 0);
                        }
                    }
                }
            }
            else if (fgPix != null)
            {
                // Instant preview normal estimation from real FG alpha dome + luminance folds
                Array.Copy(ndFgAlpha, ndFine, ndFgAlpha.Length);
                BoxBlurPreview(ndFine, ndTmp, PW, PH, 9); // soft volume dome
                Array.Copy(ndFgLuma, ndBroad, ndFgLuma.Length);
                BoxBlurPreview(ndBroad, ndTmp, PW, PH, 1);

                for (int y = 0; y < PH; y++)
                {
                    int ym = Math.Max(0, y - 1), yp = Math.Min(PH - 1, y + 1);
                    for (int x = 0; x < PW; x++)
                    {
                        int xm = Math.Max(0, x - 1), xp = Math.Min(PW - 1, x + 1);
                        int idx = y * PW + x;
                        float a = ndFgAlpha[idx];
                        if (a < 0.05f)
                        {
                            ndNormX[idx] = 0f; ndNormY[idx] = 0f; ndNormZ[idx] = 1f;
                            continue;
                        }
                        float dAx = (ndFine[y * PW + xp] - ndFine[y * PW + xm]) * 12.0f;
                        float dAy = (ndFine[yp * PW + x] - ndFine[ym * PW + x]) * 12.0f;
                        float dLx = (ndBroad[y * PW + xp] - ndBroad[y * PW + xm]) * 2.4f;
                        float dLy = (ndBroad[yp * PW + x] - ndBroad[ym * PW + x]) * 2.4f;
                        float vx = Math.Max(-0.92f, Math.Min(0.92f, -dAx - dLx));
                        float vy = Math.Max(-0.92f, Math.Min(0.92f, dAy + dLy));
                        float vz = (float)Math.Sqrt(Math.Max(0.12f, 1.0f - Math.Min(0.88f, vx * vx + vy * vy)));
                        float len = (float)Math.Sqrt(vx * vx + vy * vy + vz * vz);
                        ndNormX[idx] = vx / len; ndNormY[idx] = vy / len; ndNormZ[idx] = vz / len;
                    }
                }
            }

            if (depthPix != null)
            {
                for (int i = 0; i < PW * PH; i++)
                {
                    byte b = depthPix[i * 4 + 0], g = depthPix[i * 4 + 1], r = depthPix[i * 4 + 2], a = depthPix[i * 4 + 3];
                    ndDepth[i] = a == 0 ? 0f : (0.299f * r + 0.587f * g + 0.114f * b) / 255.0f;
                }
            }
            else
            {
                // Instant preview depth estimation (foreground dome + vertical perspective floor)
                Array.Copy(ndFgAlpha, ndFine, ndFgAlpha.Length);
                BoxBlurPreview(ndFine, ndTmp, PW, PH, 10);
                for (int y = 0; y < PH; y++)
                {
                    double ny = (double)y / PH;
                    float bgD = (float)(0.05 + (ny > 0.56 ? (ny - 0.56) * 0.42 : 0.0));
                    for (int x = 0; x < PW; x++)
                    {
                        int idx = y * PW + x;
                        float a = ndFgAlpha[idx];
                        float dome = ndFine[idx];
                        float fgD = (float)Math.Min(0.98, 0.52 + dome * 0.34 + ndFgLuma[idx] * 0.08 + ny * 0.08);
                        ndDepth[idx] = fgD * a + bgD * (1.0f - a);
                    }
                }
            }

            if (txtNdPrevInfo != null) txtNdPrevInfo.Text = label;
        }

        private void ComputeEnhancedPreviewNormals()
        {
            double sharpen = sldEnhSharpen != null ? sldEnhSharpen.Value : 1.05;
            double bumpGain = sldEnhBump != null ? sldEnhBump.Value : 12.0;
            double logoCap = sldEnhLogo != null ? sldEnhLogo.Value : 0.040;

            // Stage 1: Tangent Unsharp on nx, ny
            Array.Copy(ndNormX, ndBx, ndNormX.Length);
            Array.Copy(ndNormY, ndBy, ndNormY.Length);
            BoxBlurPreview(ndBx, ndTmp, PW, PH, 2);
            BoxBlurPreview(ndBy, ndTmp, PW, PH, 2);

            // Stage 2: High-pass FG fold bump with eroded inner alpha mask + logo soft cap
            Array.Copy(ndFgLuma, ndFine, ndFgLuma.Length);
            BoxBlurPreview(ndFine, ndTmp, PW, PH, 1);
            Array.Copy(ndFgLuma, ndBroad, ndFgLuma.Length);
            BoxBlurPreview(ndBroad, ndTmp, PW, PH, 4);

            // 2px inner erosion of FG alpha so silhouette boundary never gets fake bump
            for (int y = 0; y < PH; y++)
            {
                int y0 = Math.Max(0, y - 2), y1 = Math.Min(PH - 1, y + 2);
                for (int x = 0; x < PW; x++)
                {
                    int x0 = Math.Max(0, x - 2), x1 = Math.Min(PW - 1, x + 2);
                    float m = 1.0f;
                    for (int yy = y0; yy <= y1; yy++)
                    {
                        int row = yy * PW;
                        for (int xx = x0; xx <= x1; xx++)
                        {
                            float av = ndFgAlpha[row + xx];
                            if (av < m) m = av;
                        }
                    }
                    ndErode[y * PW + x] = m;
                }
            }

            double effBump = bumpGain * 0.72;
            for (int y = 0; y < PH; y++)
            {
                int ym = Math.Max(0, y - 1), yp = Math.Min(PH - 1, y + 1);
                for (int x = 0; x < PW; x++)
                {
                    int xm = Math.Max(0, x - 1), xp = Math.Min(PW - 1, x + 1);
                    int i = y * PW + x;

                    double nx = ndNormX[i] + sharpen * (ndNormX[i] - ndBx[i]);
                    double ny = ndNormY[i] + sharpen * (ndNormY[i] - ndBy[i]);
                    double nz = ndNormZ[i];

                    float mask = ndErode[i];
                    if (mask > 0.01f && effBump > 0.01)
                    {
                        double hpL = ndFine[y * PW + xm] - ndBroad[y * PW + xm];
                        double hpR = ndFine[y * PW + xp] - ndBroad[y * PW + xp];
                        double hpU = ndFine[ym * PW + x] - ndBroad[ym * PW + x];
                        double hpD = ndFine[yp * PW + x] - ndBroad[yp * PW + x];
                        double gx = (hpR - hpL) * 0.5;
                        double gy = (hpD - hpU) * 0.5;
                        double gMag = Math.Sqrt(gx * gx + gy * gy);
                        double softCap = logoCap / (gMag + logoCap);
                        nx += -gx * effBump * softCap * mask;
                        ny += gy * effBump * softCap * mask;
                    }

                    nx = Math.Max(-0.98, Math.Min(0.98, nx));
                    ny = Math.Max(-0.98, Math.Min(0.98, ny));
                    nz = Math.Max(0.12, nz);
                    double len = Math.Sqrt(nx * nx + ny * ny + nz * nz);
                    ndEnhX[i] = (float)(nx / len);
                    ndEnhY[i] = (float)(ny / len);
                    ndEnhZ[i] = (float)(nz / len);
                }
            }
        }

        private void RenderNdPreview()
        {
            if (imgNdPreview == null) return;
            if (ndPreviewBmp == null)
            {
                ndPreviewBmp = new WriteableBitmap(PW, PH, 96, 96, PixelFormats.Bgra32, null);
                imgNdPreview.Source = ndPreviewBmp;
            }

            bool isEnhanceMode = rbNdEnhance != null && rbNdEnhance.IsChecked == true;
            if (isEnhanceMode) ComputeEnhancedPreviewNormals();

            float[] useX = isEnhanceMode ? ndEnhX : ndNormX;
            float[] useY = isEnhanceMode ? ndEnhY : ndNormY;
            float[] useZ = isEnhanceMode ? ndEnhZ : ndNormZ;

            int view = 0; // 0=Normal, 1=Depth, 2=Split, 3=Relight
            if (rbNdViewDepth != null && rbNdViewDepth.IsChecked == true) view = 1;
            else if (rbNdViewSplit != null && rbNdViewSplit.IsChecked == true) view = 2;
            else if (rbNdViewRelight != null && rbNdViewRelight.IsChecked == true) view = 3;

            int midX = PW / 2;

            // Dual key+rim light vectors for real-time 3D relight inspection
            double l1x = -0.58, l1y = 0.52, l1z = 0.63; // Warm Amber Key (upper-left)
            double l2x = 0.74, l2y = 0.25, l2z = 0.62;  // Cool Cyan Rim (right)

            for (int y = 0; y < PH; y++)
            {
                int row = y * PW;
                for (int x = 0; x < PW; x++)
                {
                    int i = row + x;
                    int idx4 = i * 4;
                    double r = 10, g = 13, b = 20;

                    if (view == 0) // Normal
                    {
                        float fa = ndFgAlpha[i];
                        if (fa > 0.02f || ndHasRealNormal)
                        {
                            double nr = (useX[i] * 0.5 + 0.5) * 255.0;
                            double ng = (useY[i] * 0.5 + 0.5) * 255.0;
                            double nb = (useZ[i] * 0.5 + 0.5) * 255.0;
                            double w = ndHasRealNormal ? 1.0 : fa;
                            r = nr * w + 14.0 * (1.0 - w);
                            g = ng * w + 18.0 * (1.0 - w);
                            b = nb * w + 30.0 * (1.0 - w);
                        }
                        else { r = 14; g = 18; b = 30; }
                    }
                    else if (view == 1) // Depth
                    {
                        double dv = Math.Max(0.0, Math.Min(1.0, ndDepth[i])) * 255.0;
                        r = dv; g = dv; b = dv;
                    }
                    else if (view == 2) // Split Compare
                    {
                        if (x == midX)
                        {
                            r = 245; g = 158; b = 11; // Amber split divider
                        }
                        else if (isEnhanceMode)
                        {
                            // Left: Original Normal | Right: Enhanced Normal
                            float sx = x < midX ? ndNormX[i] : ndEnhX[i];
                            float sy = x < midX ? ndNormY[i] : ndEnhY[i];
                            float sz = x < midX ? ndNormZ[i] : ndEnhZ[i];
                            float fa = ndFgAlpha[i];
                            double w = ndHasRealNormal ? 1.0 : fa;
                            r = ((sx * 0.5 + 0.5) * 255.0) * w + 14.0 * (1.0 - w);
                            g = ((sy * 0.5 + 0.5) * 255.0) * w + 18.0 * (1.0 - w);
                            b = ((sz * 0.5 + 0.5) * 255.0) * w + 30.0 * (1.0 - w);
                        }
                        else if (x < midX)
                        {
                            // Left: Normal
                            float fa = ndFgAlpha[i];
                            double w = ndHasRealNormal ? 1.0 : fa;
                            r = ((useX[i] * 0.5 + 0.5) * 255.0) * w + 14.0 * (1.0 - w);
                            g = ((useY[i] * 0.5 + 0.5) * 255.0) * w + 18.0 * (1.0 - w);
                            b = ((useZ[i] * 0.5 + 0.5) * 255.0) * w + 30.0 * (1.0 - w);
                        }
                        else
                        {
                            // Right: Depth
                            double dv = Math.Max(0.0, Math.Min(1.0, ndDepth[i])) * 255.0;
                            r = dv; g = dv; b = dv;
                        }
                    }
                    else // view == 3: Real-time 3D Dual-Light Relight
                    {
                        double bgR = 14 + (double)y / PH * 18;
                        double bgG = 18 + (double)y / PH * 22;
                        double bgB = 28 + (double)y / PH * 32;
                        float fa = ndFgAlpha[i];
                        if (fa > 0.02f)
                        {
                            double nx = useX[i], ny = useY[i], nz = useZ[i];
                            double d1 = Math.Max(0.0, nx * l1x + ny * l1y + nz * l1z);
                            double d2 = Math.Max(0.0, nx * l2x + ny * l2y + nz * l2z);
                            double downAtten = Math.Max(0.0, Math.Min(1.0, (ny + 0.35) / 0.65));
                            double rim = Math.Pow(Math.Max(0.0, 1.0 - nz), 2.2) * downAtten;
                            double spec = Math.Pow(d1, 10.0) * 0.55;

                            double ab = ndFgBgra[idx4 + 0] / 255.0;
                            double ag = ndFgBgra[idx4 + 1] / 255.0;
                            double ar = ndFgBgra[idx4 + 2] / 255.0;
                            if (ar + ag + ab < 0.05) { ar = 0.65; ag = 0.68; ab = 0.74; }

                            double litR = ar * (0.24 + d1 * 1.12 + d2 * 0.20) + rim * 0.42 + spec * 1.00;
                            double litG = ag * (0.24 + d1 * 0.88 + d2 * 0.55) + rim * 0.58 + spec * 0.86;
                            double litB = ab * (0.28 + d1 * 0.52 + d2 * 1.18) + rim * 0.88 + spec * 0.65;

                            r = Math.Min(255.0, litR * 255.0) * fa + bgR * (1.0 - fa);
                            g = Math.Min(255.0, litG * 255.0) * fa + bgG * (1.0 - fa);
                            b = Math.Min(255.0, litB * 255.0) * fa + bgB * (1.0 - fa);
                        }
                        else { r = bgR; g = bgG; b = bgB; }
                    }

                    ndOutBgra[idx4 + 0] = (byte)Math.Max(0, Math.Min(255, b));
                    ndOutBgra[idx4 + 1] = (byte)Math.Max(0, Math.Min(255, g));
                    ndOutBgra[idx4 + 2] = (byte)Math.Max(0, Math.Min(255, r));
                    ndOutBgra[idx4 + 3] = 255;
                }
            }

            ndPreviewBmp.WritePixels(new Int32Rect(0, 0, PW, PH), ndOutBgra, PW * 4, 0);
        }
    }
}
