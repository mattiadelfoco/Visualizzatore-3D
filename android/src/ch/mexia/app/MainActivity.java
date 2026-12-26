package ch.mexia.app;

import android.Manifest;
import android.annotation.TargetApi;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.DialogInterface;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Base64;
import android.view.Gravity;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * L'app dei tecnici. Le schermate arrivano dal PC dell'ufficio e restano sul telefono, così si lavora anche senza rete;
 * qui c'è quello che un sito non può fare: ricordare a quale ufficio si è collegati, fotocamera, telefonate, mappe.
 */
public class MainActivity extends Activity {
    static final int SCEGLI_FOTO = 1, CHIEDI_POSIZIONE = 2;
    private static final Set<String> FUORI = new HashSet<String>(Arrays.asList("https", "http", "tel", "sms", "mailto", "geo"));

    WebView web;
    private FrameLayout tutto;
    private View avviso;
    private ValueCallback<Uri[]> attesaFoto;
    private File scatto;
    /** la pagina che aspetta di sapere se può usare la posizione */
    private GeolocationPermissions.Callback attesaPosizione;
    private String chiPosizione;
    /** quante volte di fila il motore è caduto prima di mostrare la pagina */
    private int cadute;

    @Override protected void onCreate(Bundle stato) {
        super.onCreate(stato);
        tutto = new FrameLayout(this);
        setContentView(tutto);
        prepara();
        if (!daCollegamento(getIntent())) apri();
    }

    @Override protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        daCollegamento(i);
    }

    // ---- a quale ufficio siamo collegati ----

    String ufficio() { return getPreferences(MODE_PRIVATE).getString("ufficio", null); }

    /** Accetta solo https e solo la pagina iniziale o un invito. Restituisce null se il link non va bene. */
    static Uri leggiLink(String testo) {
        if (testo == null) return null;
        String t = testo.trim();
        if (t.indexOf("://") < 0) t = "https://" + t;
        Uri u = Uri.parse(t);
        String p = u.getPath() == null ? "" : u.getPath();
        boolean bene = "https".equalsIgnoreCase(u.getScheme()) && u.getHost() != null && u.getHost().indexOf('.') > 0 && u.getUserInfo() == null && p.matches("/?|/invito/[A-Za-z0-9_-]+/?");
        return bene ? u : null;
    }

    private boolean daCollegamento(Intent i) {
        Uri d = i == null ? null : i.getData();
        if (d == null || !"mexia".equals(d.getScheme())) return false;
        Uri u = leggiLink(d.getQueryParameter("u"));
        if (u == null) { chiediUfficio("Questo link non è un invito valido: chiedine uno nuovo all’ufficio."); return true; }
        collega(u);
        return true;
    }

    /** Un link non cambia ufficio di nascosto: se è diverso da quello di prima si chiede. */
    private void collega(final Uri u) {
        final String nuovo = "https://" + u.getEncodedAuthority();
        if (nuovo.equals(ufficio())) { vai(u.toString()); return; }
        new AlertDialog.Builder(this)
            .setTitle("Collegare l’app?")
            .setMessage("I dati che inserisci andranno a " + u.getHost() + ". Continua solo se l’invito arriva dalla tua ditta.")
            .setPositiveButton("Collega", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int n) {
                    getPreferences(MODE_PRIVATE).edit().putString("ufficio", nuovo).apply();
                    vai(u.toString());
                }
            })
            .setNegativeButton("Annulla", new DialogInterface.OnClickListener() {
                @Override public void onClick(DialogInterface d, int n) { if (web.getUrl() == null) apri(); }
            })
            .setCancelable(false).show();
    }

    private void apri() {
        if (ufficio() == null) chiediUfficio("Apri sul telefono l’invito che ti ha mandato l’ufficio e tocca “Apri l’app”. Oppure incolla qui il link."); else vai(ufficio() + "/");
    }

    private void vai(String indirizzo) { nascondi(); web.loadUrl(indirizzo); }

    // ---- schermate dell'app quando manca la pagina ----

    private void nascondi() { if (avviso != null) { tutto.removeView(avviso); avviso = null; } web.setVisibility(View.VISIBLE); }

    private LinearLayout foglio(String titolo, String testo) {
        nascondi();
        web.setVisibility(View.INVISIBLE);
        int m = px(24);
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        l.setPadding(m, m, m, m);
        l.setBackgroundColor(0xFFFFFFFF);
        TextView a = new TextView(this), b = new TextView(this);
        a.setText(titolo); a.setTextSize(24); a.setTextColor(0xFF14262F);
        b.setText(testo); b.setTextSize(16); b.setTextColor(0xFF4F6874); b.setPadding(0, px(8), 0, px(16));
        l.addView(a); l.addView(b);
        tutto.addView(l, new FrameLayout.LayoutParams(-1, -1));
        avviso = l;
        return l;
    }

    private void chiediUfficio(String testo) {
        LinearLayout l = foglio("Collega l’app all’ufficio", testo);
        final EditText campo = new EditText(this);
        campo.setHint("https://…");
        campo.setSingleLine();
        campo.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        l.addView(campo);
        l.addView(bottone("Collega", new View.OnClickListener() {
            @Override public void onClick(View v) {
                Uri u = leggiLink(campo.getText().toString());
                if (u == null) campo.setError("Incolla il link intero, comincia con https://"); else collega(u);
            }
        }));
    }

    private void nonRaggiungibile() {
        LinearLayout l = foglio("L’ufficio non risponde", "Controlla la connessione. Può anche darsi che il PC dell’ufficio sia spento.");
        l.addView(bottone("Riprova", new View.OnClickListener() { @Override public void onClick(View v) { apri(); } }));
        l.addView(bottone("Usa un altro invito", new View.OnClickListener() { @Override public void onClick(View v) { chiediUfficio("Incolla il link dell’invito nuovo."); } }));
    }

    private Button bottone(String nome, View.OnClickListener fai) {
        Button b = new Button(this);
        b.setText(nome); b.setAllCaps(false); b.setTextSize(16); b.setOnClickListener(fai);
        return b;
    }
    private int px(int dp) { return Math.round(dp * getResources().getDisplayMetrics().density); }

    // ---- pagina ----

    private void prepara() {
        web = new WebView(this);
        tutto.addView(web, 0, new FrameLayout.LayoutParams(-1, -1));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setUserAgentString(s.getUserAgentString() + " MexiAApp/1");
        CookieManager.getInstance().setAcceptCookie(true);
        web.setBackgroundColor(0xFFFFFFFF);
        web.addJavascriptInterface(new Ponte(), "MexiAAndroid");
        web.setWebViewClient(new Pagine());
        web.setWebChromeClient(new Finestre());
    }

    private boolean nostra(Uri u) { return ufficio() != null && ufficio().equals(u.getScheme() + "://" + u.getEncodedAuthority()); }

    class Pagine extends WebViewClient {
        /** Nell'app restano solo le pagine dell'ufficio: telefono, mappe e siti si aprono con la loro app. */
        @Override @SuppressWarnings("deprecation") public boolean shouldOverrideUrlLoading(WebView v, String indirizzo) {
            Uri u = Uri.parse(indirizzo);
            if (nostra(u)) return false;
            if (u.getScheme() != null && FUORI.contains(u.getScheme())) lancia(new Intent(Intent.ACTION_VIEW, u));
            return true;
        }
        @Override @TargetApi(26) public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) { return riparti(v, d.didCrash()); }
        @Override public void onPageStarted(WebView v, String u, Bitmap i) { if (avviso != null) nascondi(); }
        @Override public void onPageFinished(WebView v, String u) { if (avviso == null) cadute = 0; }
        @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) { if (r.isForMainFrame()) nonRaggiungibile(); }
        /** A PC spento risponde Cloudflare con una sua pagina di errore. */
        @Override public void onReceivedHttpError(WebView v, WebResourceRequest r, WebResourceResponse e) { if (r.isForMainFrame() && e.getStatusCode() >= 500) nonRaggiungibile(); }
    }

    /** Con poca memoria Android può chiudere il motore delle pagine: se ne apre uno nuovo dove si era rimasti. Quello che si è già salvato resta sul telefono. */
    private boolean riparti(WebView morto, boolean caduto) {
        if (morto != web) return true;
        String dove = web.getUrl();
        if (caduto) cadute++;
        attesaFoto = null;
        attesaPosizione = null;
        tutto.removeView(web);
        web.destroy();
        prepara();
        if (cadute > 1) nonParte(); else if (dove != null && nostra(Uri.parse(dove))) vai(dove); else apri();
        return true;
    }

    private void nonParte() {
        LinearLayout l = foglio("L’app si è fermata", "Prova a riaprirla. Se succede ancora, aggiorna “Android System WebView” dal Play Store.");
        l.addView(bottone("Riprova", new View.OnClickListener() { @Override public void onClick(View v) { cadute = 0; apri(); } }));
    }

    private boolean lancia(Intent i) {
        try { startActivity(i); return true; } catch (ActivityNotFoundException e) { Toast.makeText(this, "Nessuna app sul telefono può aprirlo.", Toast.LENGTH_LONG).show(); return false; }
    }

    // ---- foto ----

    class Finestre extends WebChromeClient {
        @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> risposta, FileChooserParams p) {
            if (attesaFoto != null) attesaFoto.onReceiveValue(null);
            attesaFoto = risposta;
            Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            scatto = new File(Archivio.cartella(MainActivity.this), "foto-" + System.currentTimeMillis() + ".jpg");
            Uri dove = Archivio.indirizzo(scatto);
            camera.putExtra(MediaStore.EXTRA_OUTPUT, dove);
            camera.setClipData(ClipData.newRawUri("", dove));
            camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            boolean pdf = false, foto = false;
            String[] tipi = p.getAcceptTypes();
            if (tipi != null) for (String t : tipi) { if (t == null) continue; if (t.contains("pdf")) pdf = true; if (t.startsWith("image/")) foto = true; }
            if (!pdf) foto = true;
            if (p.isCaptureEnabled()) {
                try { startActivityForResult(camera, SCEGLI_FOTO); return true; } catch (ActivityNotFoundException e) { /* senza fotocamera si sceglie dalla galleria */ }
            }
            Intent galleria = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType(!pdf ? "image/*" : foto ? "*/*" : "application/pdf");
            if (pdf && foto) galleria.putExtra(Intent.EXTRA_MIME_TYPES, new String[] {"image/*", "application/pdf"});
            galleria.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            Intent scelta = Intent.createChooser(galleria, pdf ? "Scegli una foto o un PDF" : "Aggiungi una foto");
            if (foto) scelta.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {camera});
            try { startActivityForResult(scelta, SCEGLI_FOTO); return true; } catch (ActivityNotFoundException e) { attesaFoto = null; return false; }
        }

        /** Solo le pagine dell'ufficio possono chiedere dove siamo, e solo se il tecnico ha detto di sì ad Android. */
        @Override public void onGeolocationPermissionsShowPrompt(String origine, GeolocationPermissions.Callback risposta) {
            if (!nostra(Uri.parse(origine))) { risposta.invoke(origine, false, false); return; }
            if (vedePosizione()) { risposta.invoke(origine, true, false); return; }
            if (attesaPosizione != null) attesaPosizione.invoke(chiPosizione, false, false);
            attesaPosizione = risposta;
            chiPosizione = origine;
            requestPermissions(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, CHIEDI_POSIZIONE);
        }
        @Override public void onGeolocationPermissionsHidePrompt() { attesaPosizione = null; }
    }

    /** Basta anche la posizione approssimativa: la via si può sempre correggere. */
    private boolean vedePosizione() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override public void onRequestPermissionsResult(int cosa, String[] permessi, int[] esiti) {
        if (cosa != CHIEDI_POSIZIONE || attesaPosizione == null) return;
        attesaPosizione.invoke(chiPosizione, vedePosizione(), false);
        attesaPosizione = null;
    }

    @Override protected void onActivityResult(int cosa, int esito, Intent dati) {
        if (cosa != SCEGLI_FOTO || attesaFoto == null) return;
        Uri[] foto = null;
        if (esito == RESULT_OK) {
            ClipData molte = dati == null ? null : dati.getClipData();
            if (dati != null && dati.getData() != null) foto = new Uri[] {dati.getData()};
            else if (scatto != null && scatto.length() > 0) foto = new Uri[] {Archivio.indirizzo(scatto)};
            if (molte != null && molte.getItemCount() > 0 && (scatto == null || scatto.length() == 0)) {
                foto = new Uri[molte.getItemCount()];
                for (int i = 0; i < foto.length; i++) foto[i] = molte.getItemAt(i).getUri();
            }
        }
        attesaFoto.onReceiveValue(foto);
        attesaFoto = null;
    }

    // ---- documenti da condividere ----

    class Ponte {
        /** Chiamato dalla pagina per il PDF o l'Excel del mese. */
        @JavascriptInterface public void salva(final String nome, final String tipo, final String base64) {
            runOnUiThread(new Runnable() { @Override public void run() { condividi(nome, tipo, base64); } });
        }
    }

    void condividi(String nome, String tipo, String base64) {
        try {
            File f = new File(Archivio.cartella(this), nome.replaceAll("[^\\p{L}\\p{N} ._-]", "_").replaceAll("^\\.+", ""));
            FileOutputStream o = new FileOutputStream(f);
            try { o.write(Base64.decode(base64, Base64.DEFAULT)); } finally { o.close(); }
            Uri u = Archivio.indirizzo(f);
            Intent i = new Intent(Intent.ACTION_SEND).setType(tipo == null || tipo.isEmpty() ? "application/octet-stream" : tipo).putExtra(Intent.EXTRA_STREAM, u);
            i.setClipData(ClipData.newRawUri("", u));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent scelta = Intent.createChooser(i, nome);
            Intent guarda = new Intent(Intent.ACTION_VIEW).setDataAndType(u, i.getType()).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            scelta.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[] {guarda});
            lancia(scelta);
        } catch (IOException | IllegalArgumentException e) {
            Toast.makeText(this, "Non riesco a preparare il file.", Toast.LENGTH_LONG).show();
        }
    }

    // ---- telefono ----

    @Override protected void onResume() {
        super.onResume();
        web.onResume();
        pulisci();
    }
    @Override protected void onPause() { CookieManager.getInstance().flush(); super.onPause(); }

    /** Le foto già mandate non servono più: si buttano dopo un giorno. */
    private void pulisci() {
        File[] f = Archivio.cartella(this).listFiles();
        if (f != null) for (File x : f) if (x.lastModified() < System.currentTimeMillis() - 86400000L) x.delete();
    }

    @Override public void onBackPressed() { if (avviso == null && web.canGoBack()) web.goBack(); else moveTaskToBack(true); }
}
