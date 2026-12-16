using System;
using System.Collections.Generic;

namespace H5PlatformSDK
{
    /// <summary>One in-app product with the platform's own price. Show <see cref="PriceText"/>; never hardcode prices.</summary>
    public sealed class H5Product
    {
        public string Id;
        public string Title;
        public string Description;
        /// <summary>Price as the platform shows it (with currency).</summary>
        public string PriceText;
        public float PriceValue;
        public string PriceCurrency;
    }

    /// <summary>A purchase that was bought but not consumed yet.</summary>
    public sealed class H5Purchase
    {
        public string Id;
    }

    public enum H5PurchaseStatus { Success, Cancelled, Unsupported, Error }

    public sealed class H5PurchaseResult
    {
        public bool Ok => Status == H5PurchaseStatus.Success;
        public H5PurchaseStatus Status;
        public string Id;
    }
}
