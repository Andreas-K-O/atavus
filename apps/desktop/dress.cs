// Gives the .exe the program's own icon, name and version, where it has
// Electron's (build.mjs; Windows only):  dress <exe> <icon.ico> <version.bin>
using System; using System.Collections.Generic; using System.IO; using System.Runtime.InteropServices;
static class Dress {
  delegate bool Each(IntPtr m, IntPtr type, IntPtr name, IntPtr p);
  delegate bool EachLanguage(IntPtr m, IntPtr type, IntPtr name, ushort lang, IntPtr p);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr LoadLibraryEx(string f, IntPtr r, uint flags);
  [DllImport("kernel32")] static extern bool FreeLibrary(IntPtr m);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool EnumResourceNames(IntPtr m, IntPtr type, Each f, IntPtr p);
  [DllImport("kernel32", CharSet = CharSet.Unicode)] static extern bool EnumResourceLanguages(IntPtr m, IntPtr type, IntPtr name, EachLanguage f, IntPtr p);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern IntPtr BeginUpdateResource(string f, bool clear);
  [DllImport("kernel32", SetLastError = true, CharSet = CharSet.Unicode)] static extern bool UpdateResource(IntPtr h, IntPtr type, IntPtr name, ushort lang, byte[] data, int n);
  [DllImport("kernel32", SetLastError = true)] static extern bool EndUpdateResource(IntPtr h, bool drop);
  class Old { public int Type; public IntPtr Name; public string Text; public ushort Lang; }
  const int ICON = 3, GROUP = 14, VERSION = 16; const ushort ENGLISH = 1033;
  static void Must(bool ok) { if (!ok) throw new System.ComponentModel.Win32Exception(); }
  static int Main(string[] a) {
    string exe = a[0]; byte[] ico = File.ReadAllBytes(a[1]), version = File.ReadAllBytes(a[2]); var old = new List<Old>();
    IntPtr m = LoadLibraryEx(exe, IntPtr.Zero, 2); Must(m != IntPtr.Zero);
    foreach (int type in new[] { ICON, GROUP, VERSION }) EnumResourceNames(m, (IntPtr)type, delegate(IntPtr x, IntPtr t, IntPtr name, IntPtr p) {
      bool number = ((long)name >> 16) == 0; string text = number ? null : Marshal.PtrToStringUni(name);
      EnumResourceLanguages(m, t, name, delegate(IntPtr y, IntPtr t2, IntPtr n2, ushort lang, IntPtr q) { old.Add(new Old { Type = type, Name = number ? name : IntPtr.Zero, Text = text, Lang = lang }); return true; }, IntPtr.Zero);
      return true;
    }, IntPtr.Zero);
    FreeLibrary(m);
    IntPtr h = BeginUpdateResource(exe, false); Must(h != IntPtr.Zero);
    foreach (Old o in old) { IntPtr s = o.Text != null ? Marshal.StringToHGlobalUni(o.Text) : o.Name; Must(UpdateResource(h, (IntPtr)o.Type, s, o.Lang, null, 0)); }
    int count = BitConverter.ToUInt16(ico, 4); var group = new MemoryStream(); group.Write(ico, 0, 6);
    for (int i = 0; i < count; i++) {
      int e = 6 + 16 * i, size = BitConverter.ToInt32(ico, e + 8), at = BitConverter.ToInt32(ico, e + 12); var one = new byte[size]; Array.Copy(ico, at, one, 0, size);
      Must(UpdateResource(h, (IntPtr)ICON, (IntPtr)(i + 1), ENGLISH, one, size)); group.Write(ico, e, 12); group.Write(BitConverter.GetBytes((ushort)(i + 1)), 0, 2);
    }
    Must(UpdateResource(h, (IntPtr)GROUP, (IntPtr)1, ENGLISH, group.ToArray(), (int)group.Length));
    Must(UpdateResource(h, (IntPtr)VERSION, (IntPtr)1, ENGLISH, version, version.Length));
    Must(EndUpdateResource(h, false));
    return 0;
  }
}
