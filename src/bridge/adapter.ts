/**
 * aphtml – Bridge Adapter Interface
 *
 * How to implement a bridge for React Native:
 *
 *   import type { BridgeAdapter, BridgeMessage } from "aphtml";
 *   import { WebView } from "react-native-webview";
 *
 *   export class RNBridge implements BridgeAdapter {
 *     private refs = new Map<string, React.RefObject<WebView>>();
 *     private listeners: Array<(msg: BridgeMessage) => void> = [];
 *
 *     registerRef(pageId: string, ref: React.RefObject<WebView>) {
 *       this.refs.set(pageId, ref);
 *     }
 *
 *     async showPage(pageId: string, html: string) {
 *       // trigger navigation or state update to mount WebView with this html
 *     }
 *
 *     async patchPage(pageId: string, selector: string, html: string) {
 *       const ref = this.refs.get(pageId);
 *       if (!ref?.current) return false;
 *       const escaped = JSON.stringify(html);
 *       const script = `
 *         (function(){
 *           var el = document.querySelector(${JSON.stringify(selector)});
 *           if(el){ el.outerHTML = ${escaped}; return true; }
 *           return false;
 *         })();
 *       `;
 *       ref.current.injectJavaScript(script);
 *       return true;
 *     }
 *
 *     // ... implement remaining methods
 *   }
 *
 * The JavaScript bridge injection snippet to embed in your HTML
 * (so the WebView can POST messages back):
 *
 *   window.__aphtml = {
 *     post: function(type, data) {
 *       // React Native
 *       if (window.ReactNativeWebView)
 *         window.ReactNativeWebView.postMessage(JSON.stringify({ type, data }));
 *       // Capacitor
 *       else if (window.Capacitor)
 *         window.Capacitor.Plugins.App.postMessage({ type, data });
 *       // iOS WKWebView
 *       else if (window.webkit?.messageHandlers?.aphtml)
 *         window.webkit.messageHandlers.aphtml.postMessage({ type, data });
 *       // Android JavascriptInterface
 *       else if (window.ApHtmlBridge)
 *         window.ApHtmlBridge.postMessage(JSON.stringify({ type, data }));
 *     }
 *   };
 */

export type { BridgeAdapter, BridgeMessage } from "../types";

/**
 * JavaScript snippet to inject into every managed page so the WebView
 * can send messages back to the native layer via any supported bridge.
 */
export const BRIDGE_CLIENT_JS = `
<script data-aphtml-bridge>
(function(){
  window.__aphtml = window.__aphtml || {};
  window.__aphtml._rpcSeq = 0;
  window.__aphtml._pending = {};

  window.__aphtml.post = function(type, data) {
    var msg = JSON.stringify({ type: type, data: data });
    if (window.ReactNativeWebView) {
      window.ReactNativeWebView.postMessage(msg);
    } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.aphtml) {
      window.webkit.messageHandlers.aphtml.postMessage({ type: type, data: data });
    } else if (window.ApHtmlBridge) {
      window.ApHtmlBridge.postMessage(msg);
    } else if (window.parent && window.parent !== window) {
      window.parent.postMessage({ __aphtml: true, type: type, data: data }, '*');
    }
  };

  window.__aphtml.call = function(method, params) {
    return new Promise(function(resolve, reject) {
      var id = '__rpc_' + (++window.__aphtml._rpcSeq);
      window.__aphtml._pending[id] = { resolve: resolve, reject: reject };
      window.__aphtml.post('rpc', { id: id, method: method, params: params });
      setTimeout(function() {
        if (window.__aphtml._pending[id]) {
          window.__aphtml._pending[id].reject(new Error('RPC timeout'));
          delete window.__aphtml._pending[id];
        }
      }, 30000);
    });
  };

  window.__aphtml._rpcResolve = function(msg) {
    var p = window.__aphtml._pending[msg.id];
    if (p) {
      p.resolve(msg.result);
      delete window.__aphtml._pending[msg.id];
    }
  };

  window.__aphtml._rpcReject = function(msg) {
    var p = window.__aphtml._pending[msg.id];
    if (p) {
      p.reject(new Error(msg.error));
      delete window.__aphtml._pending[msg.id];
    }
  };

  // Signal that the bridge is ready
  window.__aphtml.post('bridge:ready', { url: location.href });
})();
</script>
`.trim();
