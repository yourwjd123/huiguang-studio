using System;
using System.Runtime.InteropServices;

// Generic credentials are scoped to this Windows user and computer.
// The only transport is the launcher's private redirected pipes to the bundled server.
internal static class Vault
{
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct Credential
    {
        internal uint Flags, Type;
        internal string TargetName, Comment;
        internal long LastWritten;
        internal uint Size;
        internal IntPtr Blob;
        internal uint Persist, AttributeCount;
        internal IntPtr Attributes;
        internal string Alias, UserName;
    }

    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredWriteW(ref Credential credential, uint flags);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredReadW(string target, uint type, uint flags, out IntPtr value);
    [DllImport("advapi32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CredDeleteW(string target, uint type, uint flags);
    [DllImport("advapi32.dll")]
    private static extern void CredFree(IntPtr value);

    private const uint Generic = 1, LocalMachine = 2;
    private const int NotFound = 1168;

    internal static string Handle(string line, bool test)
    {
        try
        {
            string[] parts = line.Split(' ');
            if (parts.Length != 3 || (parts[1] != "image" && parts[1] != "text")) return "ERROR";
            string name = "HuiguangStudio/" + parts[1];
            if (test) name += "/test-" + System.IO.Path.GetFileName(Studio.Root.TrimEnd('\\')) +
                "-" + Environment.GetEnvironmentVariable("HUIGUANG_TEST_ID");
            if (parts[2] == "DELETE")
                return CredDeleteW(name, Generic, 0) || Marshal.GetLastWin32Error() == NotFound ? "OK" : "ERROR";
            if (parts[2] == "READ")
            {
                IntPtr ptr;
                if (!CredReadW(name, Generic, 0, out ptr))
                    return Marshal.GetLastWin32Error() == NotFound ? "EMPTY" : "ERROR";
                try
                {
                    Credential saved = (Credential)Marshal.PtrToStructure(ptr, typeof(Credential));
                    byte[] bytes = new byte[saved.Size];
                    Marshal.Copy(saved.Blob, bytes, 0, bytes.Length);
                    try { return Convert.ToBase64String(bytes); }
                    finally { Array.Clear(bytes, 0, bytes.Length); }
                }
                finally { CredFree(ptr); }
            }
            byte[] data = Convert.FromBase64String(parts[2]);
            if (data.Length == 0 || data.Length > 2560) return "ERROR";
            GCHandle handle = GCHandle.Alloc(data, GCHandleType.Pinned);
            try
            {
                var credential = new Credential {
                    Type = Generic, TargetName = name, UserName = "Huiguang Studio",
                    Size = (uint)data.Length, Blob = handle.AddrOfPinnedObject(), Persist = LocalMachine
                };
                return CredWriteW(ref credential, 0) ? "OK" : "ERROR";
            }
            finally { Array.Clear(data, 0, data.Length); handle.Free(); }
        }
        catch { return "ERROR"; }
    }
}
