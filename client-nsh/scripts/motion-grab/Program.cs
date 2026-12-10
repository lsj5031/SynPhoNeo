// Grabs a window's frames at a fixed rate, without taking the foreground: it asks
// the window to paint itself into a memory bitmap (`PrintWindow`, full content), so
// the window may sit behind anything on screen and the person using the machine is
// not touched. Frames that changed are written to one raw BGR file, with a CSV of
// every frame's index and time (identical frames are not written again).
//
//   motion-grab --title SynPhoNeo --out DIR [--fps 60] [--seconds 12]
//               [--wait 30] [--crop x,y,w,h]
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

sealed class Grab
{
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct BITMAPINFOHEADER
    {
        public uint biSize;
        public int biWidth, biHeight;
        public ushort biPlanes, biBitCount;
        public uint biCompression, biSizeImage;
        public int biXPelsPerMeter, biYPelsPerMeter;
        public uint biClrUsed, biClrImportant;
    }

    public delegate bool EnumProc(IntPtr hwnd, IntPtr param);

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr param);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextW(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowTextLengthW(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern IntPtr GetWindowDC(IntPtr h);
    [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr h, IntPtr dc);
    [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr dc, uint flags);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern IntPtr CreateCompatibleBitmap(IntPtr dc, int w, int h);
    [DllImport("gdi32.dll")] public static extern IntPtr SelectObject(IntPtr dc, IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteObject(IntPtr obj);
    [DllImport("gdi32.dll")] public static extern bool DeleteDC(IntPtr dc);
    [DllImport("gdi32.dll")] public static extern int GetDIBits(IntPtr dc, IntPtr bmp, uint start, uint lines, byte[] bits, ref BITMAPINFOHEADER info, uint usage);
    [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool InvalidateRect(IntPtr h, IntPtr rect, bool erase);
    [DllImport("user32.dll")] public static extern bool UpdateWindow(IntPtr h);

    /// The first visible window whose title starts with `title`.
    static IntPtr Find(string title)
    {
        IntPtr found = IntPtr.Zero;
        EnumWindows((hwnd, _) =>
        {
            if (!IsWindowVisible(hwnd)) return true;
            int n = GetWindowTextLengthW(hwnd);
            if (n <= 0) return true;
            var sb = new StringBuilder(n + 1);
            GetWindowTextW(hwnd, sb, sb.Capacity);
            if (!sb.ToString().StartsWith(title, StringComparison.Ordinal)) return true;
            found = hwnd;
            return false;
        }, IntPtr.Zero);
        return found;
    }

    static int Main(string[] args)
    {
        string title = "SynPhoNeo", outDir = "frames";
        int fps = 60;
        double seconds = 12, wait = 30;
        bool raise = false, blt = false;
        int cropX = 0, cropY = 0, cropW = 0, cropH = 0;
        for (int i = 0; i < args.Length - 1; i++)
        {
            switch (args[i])
            {
                case "--title": title = args[++i]; break;
                case "--out": outDir = args[++i]; break;
                case "--fps": fps = int.Parse(args[++i]); break;
                case "--seconds": seconds = double.Parse(args[++i]); break;
                case "--wait": wait = double.Parse(args[++i]); break;
                case "--raise": raise = true; break;
                case "--blt": blt = true; break;
                case "--crop":
                    var parts = args[++i].Split(',');
                    cropX = int.Parse(parts[0]); cropY = int.Parse(parts[1]);
                    cropW = int.Parse(parts[2]); cropH = int.Parse(parts[3]);
                    break;
            }
        }

        var clock = Stopwatch.StartNew();
        long startedEpoch = 0;
        IntPtr hwnd = IntPtr.Zero;
        while (hwnd == IntPtr.Zero && clock.Elapsed.TotalSeconds < wait)
        {
            hwnd = Find(title);
            if (hwnd == IntPtr.Zero) Thread.Sleep(50);
        }
        if (hwnd == IntPtr.Zero)
        {
            Console.Error.WriteLine($"no window whose title starts with '{title}' after {wait}s");
            return 2;
        }

        GetWindowRect(hwnd, out var wr);
        int fullW = wr.Right - wr.Left, fullH = wr.Bottom - wr.Top;
        if (cropW <= 0 || cropH <= 0) { cropX = 0; cropY = 0; cropW = fullW; cropH = fullH; }
        cropX = Math.Clamp(cropX, 0, fullW - 1);
        cropY = Math.Clamp(cropY, 0, fullH - 1);
        cropW = Math.Clamp(cropW, 1, fullW - cropX);
        cropH = Math.Clamp(cropH, 1, fullH - cropY);
        Directory.CreateDirectory(outDir);
        // The moment the grab begins, on the clock the test logs with, so a move the
        // test names can be found in the frames without a guess.
        startedEpoch = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        Console.WriteLine($"window={hwnd} rect={fullW}x{fullH} crop={cropX},{cropY},{cropW},{cropH} fps={fps} started={startedEpoch}");
        File.WriteAllText(Path.Combine(outDir, "meta.json"), "{\"started_ms\":" + startedEpoch + ",\"fps\":" + fps + "}");
        if (raise)
        {
            // On top, never active: the window is seen to paint, and the person at
            // the machine keeps the keyboard.
            // Above the other windows, never active: the compositor keeps drawing it,
            // and the person at the machine keeps the keyboard.
            ShowWindow(hwnd, 8); // SW_SHOWNA
            SetWindowPos(hwnd, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); // HWND_TOP, NOSIZE|NOMOVE|NOACTIVATE
        }

        IntPtr winDc = GetWindowDC(hwnd);
        IntPtr memDc = CreateCompatibleDC(winDc);
        IntPtr bmp = CreateCompatibleBitmap(winDc, fullW, fullH);
        IntPtr previous = SelectObject(memDc, bmp);
        var info = new BITMAPINFOHEADER
        {
            biSize = (uint)Marshal.SizeOf<BITMAPINFOHEADER>(),
            biWidth = fullW,
            biHeight = -fullH, // top-down rows
            biPlanes = 1,
            biBitCount = 32,
            biCompression = 0,
        };
        var pixels = new byte[fullW * fullH * 4];
        var frame = new byte[cropW * cropH * 3];
        var writer = new BinaryWriter(File.Create(Path.Combine(outDir, "frames.bin")));
        var csv = new StreamWriter(Path.Combine(outDir, "frames.csv"), false, new UTF8Encoding(false));
        csv.WriteLine("frame,t_ms,offset,w,h");
        long offset = 0;
        int index = 0, painted = 0;
        bool any = false;
        double period = 1000.0 / fps;

        while (true)
        {
            double due = clock.Elapsed.TotalMilliseconds;
            // A window the compositor is not drawing (one behind another) keeps its
            // last surface, so ask it to paint this frame before copying it.
            InvalidateRect(hwnd, IntPtr.Zero, false);
            UpdateWindow(hwnd);
            bool ok = blt ? BitBlt(memDc, 0, 0, fullW, fullH, winDc, 0, 0, 0x00CC0020) : PrintWindow(hwnd, memDc, 2);
            GetDIBits(memDc, bmp, 0, (uint)fullH, pixels, ref info, 0);
            bool changed = !any;
            if (!any) any = true;
            else
            {
                int p = 0;
                for (int y = 0; y < cropH && !changed; y++)
                {
                    int row = ((cropY + y) * fullW + cropX) * 4;
                    for (int x = 0; x < cropW; x++)
                    {
                        int src = row + x * 4, dst = p + x * 3;
                        if (pixels[src] != frame[dst] || pixels[src + 1] != frame[dst + 1] || pixels[src + 2] != frame[dst + 2])
                        {
                            changed = true;
                            break;
                        }
                    }
                    p += cropW * 3;
                }
            }
            if (changed)
            {
                int p = 0;
                for (int y = 0; y < cropH; y++)
                {
                    int row = ((cropY + y) * fullW + cropX) * 4;
                    for (int x = 0; x < cropW; x++)
                    {
                        int src = row + x * 4;
                        frame[p++] = pixels[src];
                        frame[p++] = pixels[src + 1];
                        frame[p++] = pixels[src + 2];
                    }
                }
                writer.Write(frame);
                // A row per frame written: the frames between two rows are that one,
                // still on screen, so the CSV is the whole time line.
                csv.WriteLine($"{index},{due:F1},{offset},{cropW},{cropH}");
                offset += frame.Length;
                painted++;
            }
            index++;
            if (index == 1 && !ok) Console.Error.WriteLine("PrintWindow said no");
            if (clock.Elapsed.TotalSeconds >= seconds) break;
            double next = index * period;
            double waitMs = next - clock.Elapsed.TotalMilliseconds;
            if (waitMs > 0.4) Thread.Sleep((int)waitMs);
            else Thread.SpinWait(200);
        }

        writer.Dispose();
        csv.Dispose();
        SelectObject(memDc, previous);
        DeleteObject(bmp);
        DeleteDC(memDc);
        ReleaseDC(hwnd, winDc);
        Console.WriteLine($"frames={index} written={painted} seconds={clock.Elapsed.TotalSeconds:F2}");
        return 0;
    }
}
