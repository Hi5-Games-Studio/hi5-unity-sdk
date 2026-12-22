using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;

namespace H5PlatformSDK.Editor.Window
{
    /// <summary>
    /// Makes the loading-screen icon small: shrinks it to the size the template needs and writes a
    /// 256-colour PNG with transparency (Unity's EncodeToPNG only writes full colour). No Unity types on purpose.
    /// </summary>
    internal static class H5IconPng
    {
        private const float DitherStrength = 0.75f; // full strength adds noise, which compresses badly
        private const int RefinePasses = 8;

        /// <summary>
        /// <paramref name="rgba"/>: 4 bytes per pixel, straight alpha, top row first.
        /// The longer side is limited to <paramref name="maxSize"/>; a smaller image is never enlarged.
        /// </summary>
        public static byte[] Encode(byte[] rgba, int width, int height, int maxSize)
        {
            int w = width, h = height;
            var longest = Math.Max(width, height);
            if (longest > maxSize)
            {
                w = Math.Max(1, (int)Math.Round(width * (double)maxSize / longest));
                h = Math.Max(1, (int)Math.Round(height * (double)maxSize / longest));
                rgba = Shrink(rgba, width, height, w, h);
            }

            var pixels = new int[w * h];
            for (var i = 0; i < pixels.Length; i++)
            {
                var a = rgba[i * 4 + 3];
                // Hidden colour under fully transparent pixels only costs bytes.
                pixels[i] = a == 0 ? 0 : rgba[i * 4] | rgba[i * 4 + 1] << 8 | rgba[i * 4 + 2] << 16 | a << 24;
            }

            var indices = new byte[w * h];
            var palette = ExactPalette(pixels, indices) ?? Quantize(pixels, indices, w, h);
            return WritePng(w, h, palette, indices);
        }

        /// <summary>Area average, weighted by alpha so transparent pixels do not darken the edges.</summary>
        private static byte[] Shrink(byte[] src, int sw, int sh, int dw, int dh)
        {
            var dst = new byte[dw * dh * 4];
            double fx = (double)sw / dw, fy = (double)sh / dh;
            for (var y = 0; y < dh; y++)
            {
                double y0 = y * fy, y1 = (y + 1) * fy;
                for (var x = 0; x < dw; x++)
                {
                    double x0 = x * fx, x1 = (x + 1) * fx;
                    double r = 0, g = 0, b = 0, a = 0, area = 0;
                    for (var sy = (int)y0; sy < sh && sy < y1; sy++)
                    {
                        var cy = Math.Min(y1, sy + 1) - Math.Max(y0, sy);
                        for (var sx = (int)x0; sx < sw && sx < x1; sx++)
                        {
                            var cover = cy * (Math.Min(x1, sx + 1) - Math.Max(x0, sx));
                            var p = (sy * sw + sx) * 4;
                            var alpha = cover * src[p + 3];
                            r += src[p] * alpha;
                            g += src[p + 1] * alpha;
                            b += src[p + 2] * alpha;
                            a += alpha;
                            area += cover;
                        }
                    }
                    var o = (y * dw + x) * 4;
                    if (a <= 0) continue;
                    dst[o] = Clamp(r / a);
                    dst[o + 1] = Clamp(g / a);
                    dst[o + 2] = Clamp(b / a);
                    dst[o + 3] = Clamp(a / area);
                }
            }
            return dst;
        }

        /// <summary>Lossless case: the image already has 256 colours or fewer. Null otherwise.</summary>
        private static List<int> ExactPalette(int[] pixels, byte[] indices)
        {
            var map = new Dictionary<int, int>();
            var palette = new List<int>();
            for (var i = 0; i < pixels.Length; i++)
            {
                if (!map.TryGetValue(pixels[i], out var index))
                {
                    if (palette.Count == 256) return null;
                    index = palette.Count;
                    map.Add(pixels[i], index);
                    palette.Add(pixels[i]);
                }
                indices[i] = (byte)index;
            }
            return palette;
        }

        /// <summary>Median cut, a few k-means passes, then Floyd-Steinberg dithering. Entry 0 is fully transparent.</summary>
        private static List<int> Quantize(int[] pixels, byte[] indices, int w, int h)
        {
            var visible = new List<int>(pixels.Length);
            foreach (var p in pixels)
                if (p != 0) visible.Add(p);
            var colours = visible.ToArray();

            var boxes = new List<(int start, int count, int channel, int range)> { Measure(colours, 0, colours.Length) };
            while (boxes.Count < 255)
            {
                var pick = -1;
                long best = 0;
                for (var i = 0; i < boxes.Count; i++)
                {
                    var score = (long)boxes[i].range * boxes[i].count;
                    if (score > best) { best = score; pick = i; }
                }
                if (pick < 0) break;
                var box = boxes[pick];
                var shift = box.channel * 8;
                Array.Sort(colours, box.start, box.count, Comparer<int>.Create((l, r) => ((l >> shift) & 255) - ((r >> shift) & 255)));
                var half = box.count / 2;
                boxes[pick] = Measure(colours, box.start, half);
                boxes.Add(Measure(colours, box.start + half, box.count - half));
            }

            var palette = new List<int> { 0 };
            var sum = new long[4];
            foreach (var box in boxes)
            {
                Array.Clear(sum, 0, 4);
                for (var i = box.start; i < box.start + box.count; i++)
                    for (var c = 0; c < 4; c++) sum[c] += (colours[i] >> c * 8) & 255;
                var colour = 0;
                for (var c = 0; c < 4; c++) colour |= (int)((sum[c] + box.count / 2) / box.count) << c * 8;
                palette.Add(colour);
            }

            for (var pass = 0; pass < RefinePasses; pass++)
            {
                var total = new long[palette.Count, 4];
                var count = new int[palette.Count];
                foreach (var p in visible)
                {
                    var n = Nearest(palette, p & 255, (p >> 8) & 255, (p >> 16) & 255, (p >> 24) & 255);
                    count[n]++;
                    for (var c = 0; c < 4; c++) total[n, c] += (p >> c * 8) & 255;
                }
                for (var i = 1; i < palette.Count; i++)
                {
                    if (count[i] == 0) continue;
                    var colour = 0;
                    for (var c = 0; c < 4; c++) colour |= (int)((total[i, c] + count[i] / 2) / count[i]) << c * 8;
                    palette[i] = colour;
                }
            }

            var error = new float[(w + 2) * 2 * 4]; // current and next row, one pixel of padding per side
            var value = new int[4];
            for (var y = 0; y < h; y++)
            {
                int row = (y & 1) * (w + 2), next = ((y + 1) & 1) * (w + 2);
                Array.Clear(error, next * 4, (w + 2) * 4);
                for (var x = 0; x < w; x++)
                {
                    var i = y * w + x;
                    var p = pixels[i];
                    if (p == 0) continue; // indices[i] is already 0
                    for (var c = 0; c < 4; c++)
                        value[c] = Clamp(((p >> c * 8) & 255) + error[(row + x + 1) * 4 + c] * DitherStrength);
                    var n = Nearest(palette, value[0], value[1], value[2], value[3]);
                    indices[i] = (byte)n;
                    for (var c = 0; c < 4; c++)
                    {
                        var e = value[c] - ((palette[n] >> c * 8) & 255);
                        error[(row + x + 2) * 4 + c] += e * 7f / 16f;
                        error[(next + x) * 4 + c] += e * 3f / 16f;
                        error[(next + x + 1) * 4 + c] += e * 5f / 16f;
                        error[(next + x + 2) * 4 + c] += e * 1f / 16f;
                    }
                }
            }
            return palette;
        }

        private static (int start, int count, int channel, int range) Measure(int[] colours, int start, int count)
        {
            int channel = 0, range = 0;
            for (var c = 0; c < 4; c++)
            {
                int min = 255, max = 0;
                for (var i = start; i < start + count; i++)
                {
                    var v = (colours[i] >> c * 8) & 255;
                    if (v < min) min = v;
                    if (v > max) max = v;
                }
                if (max - min > range) { range = max - min; channel = c; }
            }
            return (start, count, channel, range);
        }

        private static int Nearest(List<int> palette, int r, int g, int b, int a)
        {
            int best = 1, bestDistance = int.MaxValue;
            for (var i = 1; i < palette.Count; i++)
            {
                var p = palette[i];
                int dr = r - (p & 255), dg = g - ((p >> 8) & 255), db = b - ((p >> 16) & 255), da = a - ((p >> 24) & 255);
                var distance = 2 * dr * dr + 4 * dg * dg + db * db + 3 * da * da;
                if (distance < bestDistance) { bestDistance = distance; best = i; }
            }
            return best;
        }

        private static byte Clamp(double v) => (byte)(v <= 0 ? 0 : v >= 255 ? 255 : v + 0.5);

        private static byte[] WritePng(int w, int h, List<int> palette, byte[] indices)
        {
            var png = new MemoryStream();
            png.Write(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }, 0, 8);

            var header = new byte[13];
            BigEndian((uint)w).CopyTo(header, 0);
            BigEndian((uint)h).CopyTo(header, 4);
            header[8] = 8; // bit depth
            header[9] = 3; // indexed colour
            Chunk(png, "IHDR", header);

            var plte = new byte[palette.Count * 3];
            var trns = new byte[palette.Count];
            for (var i = 0; i < palette.Count; i++)
            {
                for (var c = 0; c < 3; c++) plte[i * 3 + c] = (byte)(palette[i] >> c * 8);
                trns[i] = (byte)(palette[i] >> 24);
            }
            Chunk(png, "PLTE", plte);
            Chunk(png, "tRNS", trns);

            var raw = new byte[(w + 1) * h]; // each row starts with filter type 0 (none)
            for (var y = 0; y < h; y++) Buffer.BlockCopy(indices, y * w, raw, y * (w + 1) + 1, w);
            var zlib = new MemoryStream();
            zlib.WriteByte(0x78);
            zlib.WriteByte(0xDA);
            using (var deflate = new DeflateStream(zlib, CompressionLevel.Optimal, true))
                deflate.Write(raw, 0, raw.Length);
            uint s1 = 1, s2 = 0;
            foreach (var v in raw)
            {
                s1 = (s1 + v) % 65521;
                s2 = (s2 + s1) % 65521;
            }
            zlib.Write(BigEndian(s2 << 16 | s1), 0, 4);
            Chunk(png, "IDAT", zlib.ToArray());

            Chunk(png, "IEND", new byte[0]);
            return png.ToArray();
        }

        private static void Chunk(Stream png, string type, byte[] data)
        {
            var body = new byte[4 + data.Length];
            for (var i = 0; i < 4; i++) body[i] = (byte)type[i];
            data.CopyTo(body, 4);
            var crc = 0xFFFFFFFFu;
            foreach (var v in body)
            {
                crc ^= v;
                for (var bit = 0; bit < 8; bit++) crc = (crc >> 1) ^ (0xEDB88320u & (uint)-(int)(crc & 1));
            }
            png.Write(BigEndian((uint)data.Length), 0, 4);
            png.Write(body, 0, body.Length);
            png.Write(BigEndian(crc ^ 0xFFFFFFFFu), 0, 4);
        }

        private static byte[] BigEndian(uint v) => new[] { (byte)(v >> 24), (byte)(v >> 16), (byte)(v >> 8), (byte)v };
    }
}
