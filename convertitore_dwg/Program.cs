// Converte un DXF in DWG usando ACadSharp (licenza MIT).
// Uso: dxf2dwg ingresso.dxf uscita.dwg
// Esce con 0 se il DWG e' stato scritto e riletto con lo stesso numero di entita'.
using System;
using System.Linq;
using ACadSharp;
using ACadSharp.IO;

namespace Rilievo3D
{
    internal static class Program
    {
        private static int Main(string[] args)
        {
            if (args.Length != 2)
            {
                Console.Error.WriteLine("Uso: dxf2dwg ingresso.dxf uscita.dwg");
                return 2;
            }
            try
            {
                CadDocument doc = DxfReader.Read(args[0], Notifica);
                int attese = doc.Entities.Count();
                DwgWriter.Write(args[1], doc, notification: Notifica);

                CadDocument riletto = DwgReader.Read(args[1]);
                int trovate = riletto.Entities.Count();
                Console.WriteLine("versione=" + riletto.Header.Version + " entita=" + trovate);
                if (trovate != attese)
                {
                    Console.Error.WriteLine("Entita' scritte: " + trovate + ", attese: " + attese);
                    return 3;
                }
                return 0;
            }
            catch (Exception e)
            {
                Console.Error.WriteLine(e.GetType().Name + ": " + e.Message);
                return 1;
            }
        }

        private static void Notifica(object sender, NotificationEventArgs e)
        {
            if (e.NotificationType == NotificationType.Error || e.NotificationType == NotificationType.NotImplemented || e.NotificationType == NotificationType.NotSupported)
            {
                Console.Error.WriteLine("[" + e.NotificationType + "] " + e.Message);
            }
        }
    }
}
