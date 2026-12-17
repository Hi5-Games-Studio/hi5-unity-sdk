namespace H5PlatformSDK
{
    /// <summary>
    /// Kind of device the game runs on, as reported by the portal (Playgama: Bridge device type) or derived from the
    /// browser. Desktop is the default (Editor, unknown portals).
    /// </summary>
    public enum H5DeviceType
    {
        Desktop = 0,
        Mobile = 1,
        Tablet = 2,
        TV = 3,
    }
}
