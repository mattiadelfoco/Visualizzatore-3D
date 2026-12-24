package ch.idroore.app;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** Presta alle altre app un solo file alla volta: la foto da scattare o il documento da condividere. */
public class Archivio extends ContentProvider {
    static File cartella(Context c) {
        File d = new File(c.getCacheDir(), "archivio");
        d.mkdirs();
        return d;
    }

    static Uri indirizzo(File f) {
        return new Uri.Builder().scheme("content").authority("ch.idroore.app.archivio").appendPath(f.getName()).build();
    }

    private File file(Uri u) throws FileNotFoundException {
        try {
            File d = cartella(getContext()).getCanonicalFile();
            File f = new File(d, String.valueOf(u.getLastPathSegment())).getCanonicalFile();
            if (!d.equals(f.getParentFile())) throw new FileNotFoundException();
            return f;
        } catch (FileNotFoundException e) {
            throw e;
        } catch (IOException e) {
            throw new FileNotFoundException(e.getMessage());
        }
    }

    @Override public boolean onCreate() { return true; }

    @Override public ParcelFileDescriptor openFile(Uri u, String modo) throws FileNotFoundException {
        return ParcelFileDescriptor.open(file(u), ParcelFileDescriptor.parseMode(modo));
    }

    @Override public String getType(Uri u) {
        String n = String.valueOf(u.getLastPathSegment()).toLowerCase();
        if (n.endsWith(".jpg")) return "image/jpeg";
        if (n.endsWith(".pdf")) return "application/pdf";
        if (n.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        return "application/octet-stream";
    }

    @Override public Cursor query(Uri u, String[] colonne, String s, String[] a, String o) {
        String[] c = colonne == null ? new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE} : colonne;
        MatrixCursor m = new MatrixCursor(c, 1);
        try {
            File f = file(u);
            Object[] riga = new Object[c.length];
            for (int i = 0; i < c.length; i++) riga[i] = OpenableColumns.DISPLAY_NAME.equals(c[i]) ? f.getName() : OpenableColumns.SIZE.equals(c[i]) ? (Object) f.length() : null;
            m.addRow(riga);
        } catch (FileNotFoundException e) { /* nessuna riga */ }
        return m;
    }

    @Override public Uri insert(Uri u, ContentValues v) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri u, String s, String[] a) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri u, ContentValues v, String s, String[] a) { throw new UnsupportedOperationException(); }
}
