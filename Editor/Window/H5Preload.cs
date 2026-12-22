using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using UnityEditor;
using UnityEngine;

namespace H5PlatformSDK.Editor.Window
{
    /// <summary>
    /// After a neutral build: writes the preload script (Templates~/h5-preload.js) into index.html, with the files
    /// behind the Addressables keys of H5SdkConfig.preloadAddressables. No keys or no Addressables = index.html is
    /// left as Unity wrote it. Never fails a build.
    /// </summary>
    internal static class H5Preload
    {
        private const string ConfigPath = H5Paths.ProjectResourcesFolder + "/H5SdkConfig.asset";

        public static void Inject(string buildFolder)
        {
            try
            {
                var config = AssetDatabase.LoadAssetAtPath<H5SdkConfig>(ConfigPath);
                var keys = config != null ? config.preloadAddressables : null;
                if (keys == null || !keys.Any(k => !string.IsNullOrWhiteSpace(k))) return;

                var missing = new List<string>();
                var catalogType = Type.GetType("UnityEngine.AddressableAssets.ResourceLocators.ContentCatalogData, Unity.Addressables");
                var files = H5PreloadResolver.Resolve(buildFolder, keys, catalogType, missing);
                foreach (var key in missing)
                    Debug.LogWarning("[H5PlatformSDK] Preload key not found in the Addressables catalog: " + key);
                if (files.Count == 0)
                {
                    Debug.LogWarning("[H5PlatformSDK] Preload skipped: no Addressables files found for the configured keys.");
                    return;
                }

                var index = Path.Combine(buildFolder, "index.html");
                var html = File.ReadAllText(index);
                // Before the Unity loader; a custom template without it gets the script at the end of the body.
                var at = Regex.Match(html, "<script[^>]+src=[\"'][^\"']*\\.loader\\.js[\"']");
                var position = at.Success ? at.Index : html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
                if (position < 0) return;

                // The name Unity's loader gives its Cache API store.
                var cacheName = "UnityCache_" + PlayerSettings.companyName + "_" + PlayerSettings.productName;
                var script = File.ReadAllText(Path.Combine(H5Paths.TemplateSourceDir, "h5-preload.js")).TrimEnd();
                var call = "<script>\n" + script + "([" + string.Join(",", files.Select(Quote)) + "], " + Quote(cacheName) + ");\n</script>\n    ";
                File.WriteAllText(index, html.Insert(position, call));

                long bytes = files.Select(f => new FileInfo(Path.Combine(buildFolder, f))).Where(f => f.Exists).Sum(f => f.Length);
                Debug.Log($"[H5PlatformSDK] Preload: {files.Count} files, {bytes / 1048576f:0.0} MB.");
            }
            catch (Exception e) { Debug.LogWarning("[H5PlatformSDK] Preload skipped: " + e.Message); }
        }

        private static string Quote(string value)
        {
            var text = new StringBuilder("\"");
            foreach (var c in value)
            {
                if (c == '"' || c == '\\') text.Append('\\').Append(c);
                else if (c < ' ' || c == '<' || c == '\u2028' || c == '\u2029') text.Append("\\u").Append(((int)c).ToString("x4"));
                else text.Append(c);
            }
            return text.Append('"').ToString();
        }
    }
}
