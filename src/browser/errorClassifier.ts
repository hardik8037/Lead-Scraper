import { IErrorClassifier, ErrorCategory } from "./interfaces";

export class ErrorClassifier implements IErrorClassifier {
  public classify(error: Error): ErrorCategory {
    const msg = error.message.toLowerCase();
    
    // Playwright/Network timeouts
    if (msg.includes("timeout") || msg.includes("navigating to")) {
      return ErrorCategory.TIMEOUT;
    }
    // DNS failures
    if (msg.includes("err_name_not_resolved") || msg.includes("dns")) {
      return ErrorCategory.DNS;
    }
    // SSL failures
    if (msg.includes("err_cert") || msg.includes("ssl")) {
      return ErrorCategory.SSL;
    }
    // Proxy failures
    if (msg.includes("err_proxy") || msg.includes("tunnel connection failed")) {
      return ErrorCategory.PROXY;
    }
    // Target closed or detached
    if (msg.includes("target closed") || msg.includes("detached frame") || msg.includes("browser has been closed")) {
      return ErrorCategory.BROWSER;
    }
    // Captcha or rate limits (often handled by HTML parsing, but occasionally via specific error codes)
    if (msg.includes("429") || msg.includes("too many requests")) {
      return ErrorCategory.RATE_LIMIT;
    }
    if (msg.includes("403") || msg.includes("forbidden")) {
      return ErrorCategory.NETWORK;
    }

    // Default
    return ErrorCategory.UNKNOWN;
  }
}
