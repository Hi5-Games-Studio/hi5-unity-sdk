using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Reflection;

namespace H5PlatformSDK.Editor.Window
{
    /// <summary>
    /// Reads the Addressables catalog of a finished build and returns the files a set of keys/labels needs.
    /// Uses reflection so the SDK compiles with or without the Addressables package.
    /// </summary>
    internal static class H5PreloadResolver
    {
        private const string RuntimePathToken = "{UnityEngine.AddressableAssets.Addressables.RuntimePath}";
        private const string Folder = "StreamingAssets/aa";

        /// <summary>
        /// URLs relative to index.html: settings, catalog, then every bundle the keys depend on. Empty when the build
        /// has no Addressables content. Keys that are not in the catalog are added to <paramref name="missing"/>.
        /// </summary>
        public static List<string> Resolve(string buildFolder, IEnumerable<string> keys, Type catalogType, List<string> missing)
        {
            var files = new List<string>();
            var aa = Path.Combine(buildFolder, Folder);
            var catalogName = File.Exists(Path.Combine(aa, "catalog.bin")) ? "catalog.bin" : "catalog.json";
            if (catalogType == null || !File.Exists(Path.Combine(aa, catalogName))) return files;

            var catalog = LoadCatalog(catalogType, Path.Combine(aa, catalogName));
            // Internal too, and the one method both catalog formats (binary and JSON) have.
            var createLocator = FindMethod(catalogType, "CreateCustomLocator", BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Instance);
            var locator = createLocator.Invoke(catalog, Defaults(createLocator, null));
            var locate = FindMethod(locator.GetType(), "Locate", BindingFlags.Public | BindingFlags.Instance);

            var seen = new HashSet<string>();
            var bundles = new List<string>();
            foreach (var key in keys)
            {
                if (string.IsNullOrWhiteSpace(key)) continue;
                var args = new object[] { key.Trim(), null, null };
                if (!(bool)locate.Invoke(locator, args)) { missing.Add(key); continue; }
                foreach (var location in (IEnumerable)args[2]) Collect(location, seen, bundles);
            }
            if (bundles.Count == 0) return files;

            if (File.Exists(Path.Combine(aa, "settings.json"))) files.Add(Folder + "/settings.json");
            files.Add(Folder + "/" + catalogName);
            files.AddRange(bundles);
            return files;
        }

        private static void Collect(object location, HashSet<string> seen, List<string> bundles)
        {
            var type = location.GetType();
            var id = (string)type.GetProperty("InternalId").GetValue(location);
            var provider = (string)type.GetProperty("ProviderId").GetValue(location);
            if (!seen.Add(provider + "|" + id)) return;
            if (type.GetProperty("Dependencies").GetValue(location) is IEnumerable dependencies)
                foreach (var dependency in dependencies) Collect(dependency, seen, bundles);
            if (provider.IndexOf("AssetBundleProvider", StringComparison.Ordinal) < 0) return;
            var url = id.Replace(RuntimePathToken, Folder).Replace('\\', '/');
            if (!url.Contains("{")) bundles.Add(url); // other runtime tokens cannot be known at build time
        }

        private static object LoadCatalog(Type catalogType, string file)
        {
            // Internal in Addressables. The second argument (binary catalogs: resolveInternalIds) must stay false,
            // so the ids keep the RuntimePath token instead of turning into editor paths.
            var load = FindMethod(catalogType, "LoadFromFile", BindingFlags.NonPublic | BindingFlags.Public | BindingFlags.Static);
            return load.Invoke(null, Defaults(load, file));
        }

        private static MethodInfo FindMethod(Type type, string name, BindingFlags flags)
        {
            foreach (var method in type.GetMethods(flags))
                if (method.Name == name) return method;
            throw new MissingMethodException(type.FullName, name);
        }

        private static object[] Defaults(MethodInfo method, object first)
        {
            var parameters = method.GetParameters();
            var args = new object[parameters.Length];
            for (var i = 0; i < args.Length; i++)
            {
                var t = parameters[i].ParameterType;
                args[i] = t == typeof(bool) ? false : parameters[i].HasDefaultValue ? parameters[i].DefaultValue : null;
            }
            if (first != null) args[0] = first;
            return args;
        }
    }
}
