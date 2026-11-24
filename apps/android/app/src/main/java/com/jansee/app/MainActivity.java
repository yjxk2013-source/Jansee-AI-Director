package com.jansee.app;

import android.Manifest;
import android.app.Activity;
import android.app.DownloadManager;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.speech.RecognizerIntent;
import android.text.TextUtils;
import android.util.Base64;
import android.util.Log;
import android.view.KeyEvent;
import android.webkit.CookieManager;
import android.webkit.DownloadListener;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import org.json.JSONObject;

/**
 * JANSEE 安卓客户端外壳：加载线上 PWA（jansee.cn），提供文件选择/下载等原生桥接。
 * 与 PWA 共用同一套界面与业务逻辑，本壳只负责平台能力。
 */
public class MainActivity extends Activity {
    private static final String TAG = "JanseeWebView";
    private static final String APP_URL = "https://jansee.cn/";
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_PERMISSIONS = 1004;
    private static final int REQ_VOICE = 1005;
    private static final int REQ_VOICE_PERMISSION = 1006;

    private WebView webView;
    private String webViewUserAgent;
    private ValueCallback<Uri[]> filePathCallback;
    private boolean voiceStartPending = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        requestNecessaryPermissions();

        webView = new WebView(this);
        setContentView(webView);
        configureWebView();
        webView.addJavascriptInterface(new VoiceBridge(), "JanseeVoice");
        webView.addJavascriptInterface(new MediaBridge(), "JanseeBridge");
        webView.loadUrl(APP_URL);
    }

    private void requestNecessaryPermissions() {
        String[] needed = {
                Manifest.permission.CAMERA,
                Manifest.permission.READ_EXTERNAL_STORAGE,
                Manifest.permission.WRITE_EXTERNAL_STORAGE,
                Manifest.permission.RECORD_AUDIO
        };
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            needed = new String[]{
                    Manifest.permission.CAMERA,
                    Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_VIDEO,
                    Manifest.permission.RECORD_AUDIO
            };
        }
        boolean allGranted = true;
        for (String p : needed) {
            if (checkSelfPermission(p) != PackageManager.PERMISSION_GRANTED) {
                allGranted = false;
                break;
            }
        }
        if (!allGranted) {
            requestPermissions(needed, REQ_PERMISSIONS);
        }
    }

    private void configureWebView() {
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setTextZoom(100); // 关闭 WebView 字体放大，避免输入框聚焦时页面被撑大
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setJavaScriptCanOpenWindowsAutomatically(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        webViewUserAgent = s.getUserAgentString() + " JanseeAndroid/4.0";
        s.setUserAgentString(webViewUserAgent);

        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true);

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (uri == null) return false;
                String scheme = uri.getScheme();
                if (scheme == null) return false;
                if (scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https")) {
                    String host = uri.getHost();
                    if (host != null && (host.equals("jansee.cn") || host.endsWith(".jansee.cn"))) {
                        return false; // 站内，WebView 内打开
                    }
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, uri));
                    } catch (Exception e) {
                        Log.w(TAG, "no browser for " + uri, e);
                    }
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception e) {
                    Log.w(TAG, "no handler for " + uri, e);
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                super.onReceivedError(view, request, error);
                if (request.isForMainFrame()) {
                    Log.e(TAG, "main frame error: " + error.getDescription());
                }
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                Intent chooser = params.createIntent();
                try {
                    startActivityForResult(Intent.createChooser(chooser, "选择素材"), REQ_FILE_CHOOSER);
                } catch (Exception e) {
                    filePathCallback.onReceiveValue(null);
                    filePathCallback = null;
                }
                return true;
            }

            @Override
            public void onPermissionRequest(final PermissionRequest request) {
                runOnUiThread(() -> request.grant(request.getResources()));
            }
        });

        webView.setDownloadListener((url, userAgent, contentDisposition, mimeType, contentLength) -> {
            String fileName = URLUtil.guessFileName(url, contentDisposition, mimeType);
            boolean isVideo = (mimeType != null && mimeType.startsWith("video/")) || fileName.toLowerCase().endsWith(".mp4");
            boolean isImage = (mimeType != null && mimeType.startsWith("image/")) || fileName.toLowerCase().endsWith(".jpg") || fileName.toLowerCase().endsWith(".png");

            if (isVideo || isImage) {
                new Thread(() -> downloadUrlToGallery(url, fileName, mimeType)).start();
                return;
            }

            DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url));
            String cookie = CookieManager.getInstance().getCookie(url);
            if (!TextUtils.isEmpty(cookie)) req.addRequestHeader("Cookie", cookie);
            req.setTitle(fileName);
            req.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            try {
                req.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName);
                DownloadManager dm = (DownloadManager) getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    dm.enqueue(req);
                    Toast.makeText(MainActivity.this, "开始下载：" + fileName, Toast.LENGTH_SHORT).show();
                }
            } catch (Exception e) {
                Log.e(TAG, "download failed", e);
                Toast.makeText(MainActivity.this, "下载失败，请用浏览器打开", Toast.LENGTH_SHORT).show();
            }
        });
    }

    /** 原生相册保存与媒体管理桥接：支持图片、海报、成片视频直接存入系统相册并广播。 */
    public class MediaBridge {
        @JavascriptInterface
        public boolean isNativeApp() {
            return true;
        }

        @JavascriptInterface
        public void saveMedia(String base64Data, String filename, String mimeType) {
            new Thread(() -> saveBase64ToGallery(base64Data, filename, mimeType)).start();
        }

        @JavascriptInterface
        public void downloadMedia(String url, String filename, String mimeType) {
            new Thread(() -> downloadUrlToGallery(url, filename, mimeType)).start();
        }
    }

    private void saveBase64ToGallery(String base64Data, String filename, String mimeType) {
        try {
            if (TextUtils.isEmpty(base64Data)) {
                showToast("保存失败：数据为空");
                return;
            }
            if (base64Data.contains(",")) {
                base64Data = base64Data.substring(base64Data.indexOf(",") + 1);
            }
            byte[] data = Base64.decode(base64Data, Base64.DEFAULT);
            if (data == null || data.length == 0) {
                showToast("保存失败：数据解码异常");
                return;
            }
            boolean isVideo = (mimeType != null && mimeType.startsWith("video/"))
                    || (filename != null && filename.toLowerCase().endsWith(".mp4"));
            if (TextUtils.isEmpty(mimeType)) {
                mimeType = isVideo ? "video/mp4"
                        : (filename != null && filename.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");
            }

            filename = sanitizeMediaFilename(filename, mimeType);
            writeStreamToGallery(new ByteArrayInputStream(data), filename, mimeType, isVideo);
            showToast("已成功保存到系统相册");
        } catch (Exception e) {
            Log.e(TAG, "saveBase64ToGallery failed: " + e.getClass().getSimpleName());
            showToast("保存相册失败（" + e.getClass().getSimpleName() + "），请重试");
        }
    }

    private String sanitizeMediaFilename(String filename, String mimeType) {
        String safeName = filename == null ? "" : filename.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
        if (TextUtils.isEmpty(safeName) || safeName.equals(".") || safeName.equals("..")) {
            String extension = "video/mp4".equals(mimeType) ? ".mp4"
                    : ("image/png".equals(mimeType) ? ".png" : ".jpg");
            safeName = "jansee-" + System.currentTimeMillis() + extension;
        }
        return safeName;
    }

    private void writeStreamToGallery(InputStream input, String filename, String mimeType, boolean isVideo) throws Exception {
        ContentResolver resolver = getContentResolver();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            Uri collectionUri = isVideo ? MediaStore.Video.Media.EXTERNAL_CONTENT_URI : MediaStore.Images.Media.EXTERNAL_CONTENT_URI;
            ContentValues values = new ContentValues();
            values.put(MediaStore.MediaColumns.DISPLAY_NAME, filename);
            values.put(MediaStore.MediaColumns.MIME_TYPE, mimeType);
            values.put(MediaStore.MediaColumns.RELATIVE_PATH, isVideo ? Environment.DIRECTORY_DCIM + "/Jansee" : Environment.DIRECTORY_PICTURES + "/Jansee");
            values.put(MediaStore.MediaColumns.IS_PENDING, 1);

            Uri uri = resolver.insert(collectionUri, values);
            if (uri == null) {
                throw new IOException("系统媒体库无法创建保存条目");
            }
            try {
                OutputStream output = resolver.openOutputStream(uri);
                if (output == null) {
                    throw new IOException("系统媒体库无法打开输出流");
                }
                long bytesWritten = 0;
                try (OutputStream os = output) {
                    byte[] buffer = new byte[32768];
                    int len;
                    while ((len = input.read(buffer)) != -1) {
                        os.write(buffer, 0, len);
                        bytesWritten += len;
                    }
                    os.flush();
                }
                if (bytesWritten == 0) {
                    throw new IOException("下载文件为空");
                }
                values.clear();
                values.put(MediaStore.MediaColumns.IS_PENDING, 0);
                if (resolver.update(uri, values, null, null) <= 0) {
                    throw new IOException("系统媒体库未能完成保存");
                }
                return;
            } catch (Exception e) {
                try {
                    resolver.delete(uri, null, null);
                } catch (Exception cleanupError) {
                    Log.w(TAG, "failed to remove incomplete media entry: " + cleanupError.getClass().getSimpleName());
                }
                throw e;
            }
        }

        File targetDir = new File(Environment.getExternalStoragePublicDirectory(isVideo ? Environment.DIRECTORY_DCIM : Environment.DIRECTORY_PICTURES), "Jansee");
        if (!targetDir.isDirectory() && !targetDir.mkdirs()) {
            throw new IOException("无法创建系统相册目录");
        }
        File destFile = new File(targetDir, filename);
        long bytesWritten = 0;
        boolean existedBeforeWrite = destFile.exists();
        try (InputStream is = input; FileOutputStream fos = new FileOutputStream(destFile)) {
            byte[] buffer = new byte[32768];
            int len;
            while ((len = is.read(buffer)) != -1) {
                fos.write(buffer, 0, len);
                bytesWritten += len;
            }
            fos.flush();
        } catch (Exception e) {
            if (!existedBeforeWrite && destFile.exists() && !destFile.delete()) {
                Log.w(TAG, "failed to remove incomplete media file");
            }
            throw e;
        }
        if (bytesWritten == 0) {
            if (!existedBeforeWrite && destFile.exists() && !destFile.delete()) {
                Log.w(TAG, "failed to remove empty media file");
            }
            throw new IOException("下载文件为空");
        }
        MediaScannerConnection.scanFile(this, new String[]{ destFile.getAbsolutePath() }, new String[]{ mimeType }, null);
    }

    private void downloadUrlToGallery(String urlStr, String filename, String mimeType) {
        showToast("正在保存到系统相册…");
        HttpURLConnection conn = null;
        try {
            if (TextUtils.isEmpty(urlStr)) {
                throw new IOException("下载地址为空");
            }
            URL initialUrl = new URL(urlStr.startsWith("/") ? "https://jansee.cn" + urlStr : urlStr);
            String protocol = initialUrl.getProtocol();
            if (!"https".equalsIgnoreCase(protocol) && !"http".equalsIgnoreCase(protocol)) {
                throw new IOException("不支持的下载地址类型");
            }
            String targetUrl = initialUrl.toExternalForm();
            int redirects = 0;
            while (redirects < 5) {
                URL u = new URL(targetUrl);
                conn = (HttpURLConnection) u.openConnection();
                conn.setConnectTimeout(20000);
                conn.setReadTimeout(90000);
                String cookie = CookieManager.getInstance().getCookie(targetUrl);
                if (TextUtils.isEmpty(cookie) && isJanseeHost(u.getHost())) {
                    cookie = CookieManager.getInstance().getCookie("https://jansee.cn");
                }
                if (!TextUtils.isEmpty(cookie)) {
                    conn.setRequestProperty("Cookie", cookie);
                }
                conn.setRequestProperty("User-Agent", webViewUserAgent != null
                        ? webViewUserAgent : "Mozilla/5.0 JanseeAndroid/4.0");
                conn.setInstanceFollowRedirects(false);
                int status = conn.getResponseCode();
                if (status == HttpURLConnection.HTTP_MOVED_TEMP || status == HttpURLConnection.HTTP_MOVED_PERM
                        || status == HttpURLConnection.HTTP_SEE_OTHER || status == 307 || status == 308) {
                    String newUrl = conn.getHeaderField("Location");
                    if (TextUtils.isEmpty(newUrl)) {
                        throw new IOException("下载重定向缺少目标地址");
                    }
                    if (redirects == 4) {
                        throw new IOException("下载重定向次数过多");
                    }
                    targetUrl = new URL(u, newUrl).toExternalForm();
                    conn.disconnect();
                    conn = null;
                    redirects++;
                    continue;
                }
                break;
            }

            if (conn == null) {
                throw new IOException("无法连接下载地址");
            }
            int status = conn.getResponseCode();
            if (status < 200 || status >= 300) {
                throw new IOException("资源服务器响应异常 (" + status + ")");
            }

            boolean isVideo = (mimeType != null && mimeType.startsWith("video/"))
                    || (filename != null && filename.toLowerCase().endsWith(".mp4"));
            if (TextUtils.isEmpty(mimeType)) {
                mimeType = conn.getContentType();
                if (TextUtils.isEmpty(mimeType) || mimeType.contains("octet-stream")) {
                    mimeType = isVideo ? "video/mp4" : "image/jpeg";
                }
            }
            filename = sanitizeMediaFilename(filename, mimeType);
            try (InputStream input = conn.getInputStream()) {
                writeStreamToGallery(input, filename, mimeType, isVideo);
            }
            showToast("已成功保存到系统相册：" + filename);
        } catch (Exception e) {
            Log.e(TAG, "downloadUrlToGallery failed: " + e.getClass().getSimpleName());
            showToast("下载保存失败（" + e.getClass().getSimpleName() + "），请检查网络或重试");
        } finally {
            if (conn != null) {
                try { conn.disconnect(); } catch (Exception ignored) {}
            }
        }
    }

    private boolean isJanseeHost(String host) {
        return host != null && (host.equalsIgnoreCase("jansee.cn") || host.toLowerCase().endsWith(".jansee.cn"));
    }

    private void showToast(String message) {
        runOnUiThread(() -> Toast.makeText(this, message, Toast.LENGTH_SHORT).show());
    }

    private String getPathFromUri(Uri uri) {
        if (uri == null) return null;
        try {
            android.database.Cursor cursor = getContentResolver().query(uri, new String[]{MediaStore.MediaColumns.DATA}, null, null, null);
            if (cursor != null) {
                if (cursor.moveToFirst()) {
                    int index = cursor.getColumnIndex(MediaStore.MediaColumns.DATA);
                    if (index >= 0) {
                        String path = cursor.getString(index);
                        cursor.close();
                        return path;
                    }
                }
                cursor.close();
            }
        } catch (Exception ignored) {}
        return null;
    }

    /** WebView 中的语音按钮调用系统语音识别，避免依赖 WebView 不稳定支持的 Web Speech API。 */
    public class VoiceBridge {
        @JavascriptInterface
        public void start() {
            runOnUiThread(MainActivity.this::startVoiceRecognition);
        }

        @JavascriptInterface
        public void cancel() {
            runOnUiThread(() -> {
                try {
                    finishActivity(REQ_VOICE);
                } catch (Exception ignored) {
                    // 没有正在进行的语音识别时忽略
                }
            });
        }
    }

    private void startVoiceRecognition() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            voiceStartPending = true;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_VOICE_PERMISSION);
            return;
        }
        Intent intent = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        intent.putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN");
        intent.putExtra(RecognizerIntent.EXTRA_PROMPT, "说出你的创作想法");
        try {
            startActivityForResult(intent, REQ_VOICE);
        } catch (Exception e) {
            Log.w(TAG, "voice input unavailable", e);
            notifyVoiceError("这台设备暂不支持语音输入");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        if (requestCode == REQ_VOICE_PERMISSION) {
            boolean granted = grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (granted && voiceStartPending) {
                voiceStartPending = false;
                startVoiceRecognition();
            } else {
                voiceStartPending = false;
                notifyVoiceError("需要麦克风权限才能语音输入");
            }
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
    }

    private void notifyVoiceResult(String text) {
        runVoiceScript("window.__janseeVoiceResult && window.__janseeVoiceResult(" + JSONObject.quote(text) + ")");
    }

    private void notifyVoiceError(String message) {
        runVoiceScript("window.__janseeVoiceError && window.__janseeVoiceError(" + JSONObject.quote(message == null ? "" : message) + ")");
    }

    private void runVoiceScript(String script) {
        if (webView != null) {
            webView.evaluateJavascript(script, null);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent intent) {
        super.onActivityResult(requestCode, resultCode, intent);
        if (requestCode == REQ_VOICE) {
            if (resultCode == RESULT_OK && intent != null) {
                ArrayList<String> results = intent.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
                String text = results == null || results.isEmpty() ? "" : results.get(0);
                if (!TextUtils.isEmpty(text)) {
                    notifyVoiceResult(text);
                } else {
                    notifyVoiceError("没有识别到语音，请重试");
                }
            } else {
                notifyVoiceError("");
            }
            return;
        }
        if (requestCode == REQ_FILE_CHOOSER && filePathCallback != null) {
            Uri[] results = null;
            if (resultCode == RESULT_OK && intent != null) {
                String dataString = intent.getDataString();
                if (dataString != null) {
                    results = new Uri[]{Uri.parse(dataString)};
                } else if (intent.getClipData() != null) {
                    int count = intent.getClipData().getItemCount();
                    results = new Uri[count];
                    for (int i = 0; i < count; i++) {
                        results[i] = intent.getClipData().getItemAt(i).getUri();
                    }
                }
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        if (keyCode == KeyEvent.KEYCODE_BACK && webView != null && webView.canGoBack()) {
            webView.goBack();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    protected void onDestroy() {
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
