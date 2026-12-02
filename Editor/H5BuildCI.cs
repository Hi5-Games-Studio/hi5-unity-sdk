using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;
using H5PlatformSDK.Editor.Window;

namespace H5PlatformSDK.Editor
{
    /// <summary>
    /// Batchmode entry point for the neutral WebGL build, used by `h5-packager build` and CI:
    /// <code>Unity -batchmode -projectPath . -buildTarget WebGL -executeMethod H5PlatformSDK.Editor.H5BuildCI.Build
    ///   [-h5Out Builds/None/WEBGL_x] [-h5Development] -logFile build.log</code>
    /// Writes Builds/last-build.json ({ok, path, sizeBytes, seconds, errors}) and exits with 0 (success) or 1.
    /// </summary>
    public static class H5BuildCI
    {
        [Serializable]
        private class Result
        {
            public bool ok;
            public string path;
            public long sizeBytes;
            public int seconds;
            public string unityVersion;
            public bool development;
            public string[] errors = new string[0];
        }

        public static void Build()
        {
            var args = Environment.GetCommandLineArgs();
            string Arg(string name)
            {
                var i = Array.IndexOf(args, name);
                return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
            }
            var ok = Run(Arg("-h5Out"), args.Contains("-h5Development"));
            if (Application.isBatchMode) EditorApplication.Exit(ok ? 0 : 1);
        }

        /// <summary>
        /// The same build from an open Editor (agents call it through Unity MCP):
        /// <c>H5PlatformSDK.Editor.H5BuildCI.BuildFromEditor("Builds/None/WEBGL_dev", true)</c>.
        /// Blocks until the build ends and writes Builds/last-build.json; poll that file when the MCP call times out first.
        /// Returns "OK &lt;path&gt;" or "FAILED: &lt;first error&gt;". Refuses while in Play Mode.
        /// </summary>
        public static string BuildFromEditor(string folder, bool development)
        {
            if (EditorApplication.isPlayingOrWillChangePlaymode) return "FAILED: exit Play Mode first";
            var ok = Run(folder, development);
            var r = JsonUtility.FromJson<Result>(File.ReadAllText(Path.Combine("Builds", "last-build.json")));
            return ok ? "OK " + r.path : "FAILED: " + (r.errors.Length > 0 ? r.errors[0] : "see Builds/last-build.json");
        }

        private static bool Run(string folderArg, bool development)
        {
            var started = DateTime.Now;
            var result = new Result { unityVersion = Application.unityVersion, development = development };
            Directory.CreateDirectory("Builds");
            File.WriteAllText(Path.Combine("Builds", "last-build.json"), "{\"ok\":false,\"running\":true,\"errors\":[]}");
            try
            {
                var folder = folderArg ?? "Builds/None/WEBGL_" + started.ToString("yyyyMMdd_HHmmss");

                // In batchmode the player scripts are compiled by BuildPlayer with the defines set here, so a define
                // change does not need the second run that the window's Build button asks for.
                if (H5NeutralBuild.ApplySettings())
                    Debug.Log("[H5PlatformSDK] Removed legacy *_BUILD defines from WebGL settings.");

                // Release builds get the same invariants as the window's Release build (see H5BuildSettingsModel.ApplyReleaseInvariants).
                if (!result.development) H5PlatformSDK.Editor.Optimize.H5BuildSettingsModel.ApplyReleaseInvariants();
                var report = H5NeutralBuild.BuildTo(folder, result.development);
                result.path = Path.GetFullPath(folder);
                result.ok = report.summary.result == BuildResult.Succeeded;
                result.sizeBytes = (long)report.summary.totalSize;
                if (!result.ok)
                {
                    result.errors = report.steps.SelectMany(s => s.messages)
                        .Where(m => m.type == LogType.Error || m.type == LogType.Exception)
                        .Select(m => m.content).Distinct().Take(20).ToArray();
                    if (result.errors.Length == 0) result.errors = new[] { "Build " + report.summary.result + " (" + report.summary.totalErrors + " errors) - see the Unity log" };
                }
            }
            catch (Exception e)
            {
                result.ok = false;
                result.errors = new[] { e.ToString() };
            }

            result.seconds = (int)(DateTime.Now - started).TotalSeconds;
            Directory.CreateDirectory("Builds");
            File.WriteAllText(Path.Combine("Builds", "last-build.json"), JsonUtility.ToJson(result, true));
            Debug.Log("[H5PlatformSDK] H5BuildCI: " + (result.ok ? "OK " + result.path : "FAILED"));
            return result.ok;
        }
    }
}
