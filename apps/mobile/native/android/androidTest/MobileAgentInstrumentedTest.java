package com.bullebrowser.mobile;

import static org.junit.Assert.*;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import android.webkit.WebView;
import android.view.View;
import android.view.ViewGroup;
import org.json.JSONObject;
import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Real Android bridge/WebView/Keystore test. No mocked native plugin or model key. */
@RunWith(AndroidJUnit4.class)
public class MobileAgentInstrumentedTest {
    private String evaluate(WebView view, String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>(); CountDownLatch ready = new CountDownLatch(1);
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> view.evaluateJavascript(script, value -> { result.set(value); ready.countDown(); }));
        assertTrue("WebView evaluation timed out", ready.await(5, TimeUnit.SECONDS)); return result.get();
    }
    private JSONObject invoke(WebView view, String expression) throws Exception {
        String token = "__qa_" + UUID.randomUUID().toString().replace("-", ""), quoted = JSONObject.quote(token);
        evaluate(view, "(async()=>{try{window["+quoted+"]=JSON.stringify({value:await ("+expression+")});}catch(e){window["+quoted+"]=JSON.stringify({error:String(e.message||e)});}})();void 0");
        long deadline = System.currentTimeMillis()+45000;
        while (System.currentTimeMillis()<deadline) {
            String raw = evaluate(view, "window["+quoted+"]||null");
            if (raw != null && !raw.equals("null")) {
                evaluate(view, "delete window["+quoted+"]");
                return new JSONObject((String)new JSONTokener(raw).nextValue());
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Native operation timed out");
    }
    private JSONObject success(WebView view, String expression) throws Exception {
        JSONObject result=invoke(view,expression); assertFalse("Native action failed: "+result.optString("error"),result.has("error")); return result.optJSONObject("value");
    }
    private WebView findSiteView(View root, WebView bridge) {
        if (root instanceof WebView && root != bridge) return (WebView) root;
        if (root instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) root;
            for (int index = 0; index < group.getChildCount(); index++) {
                WebView found = findSiteView(group.getChildAt(index), bridge);
                if (found != null) return found;
            }
        }
        return null;
    }
    private JSONObject loadLayoutFixture(WebView site, String name, boolean responsive) throws Exception {
        String html = "<!doctype html><html><head>" + (responsive ? "<meta name='viewport' content='width=device-width,initial-scale=1'>" : "") +
            "<style>body{margin:0;font-size:16px}main{box-sizing:border-box;padding:16px;" + (responsive ? "width:100%" : "width:980px") +
            "}</style></head><body><main id='layout-fixture' data-name='" + name + "'>A readable website without a clipped right edge.</main></body></html>";
        InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> site.loadDataWithBaseURL("https://example.com/", html, "text/html", "UTF-8", null));
        long deadline = System.currentTimeMillis() + 10000;
        double previous = -1;
        int stable = 0;
        while (System.currentTimeMillis() < deadline) {
            String raw = evaluate(site, "JSON.stringify({name:document.getElementById('layout-fixture')?.dataset.name,ready:document.readyState,width:visualViewport.width,scale:visualViewport.scale,right:document.getElementById('layout-fixture')?.getBoundingClientRect().right})");
            JSONObject geometry = new JSONObject((String) new JSONTokener(raw).nextValue());
            double width = geometry.optDouble("width", 0);
            if (name.equals(geometry.optString("name")) && "complete".equals(geometry.optString("ready")) && width > 0) {
                stable = Math.abs(width - previous) < 0.5 ? stable + 1 : 0;
                if (stable >= 2) return geometry;
                previous = width;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("Website layout did not settle");
    }
    @Test public void nativeAccessBrowserIsolationAndCredentialLifecycle() throws Exception {
        assertEquals("com.bullebrowser.mobile", InstrumentationRegistry.getInstrumentation().getTargetContext().getPackageName());
        // Start from a fresh install: no saved age result or access choices.
        InstrumentationRegistry.getInstrumentation().getTargetContext().getSharedPreferences("bullebrowser-mobile",0).edit().clear().commit();
        try (ActivityScenario<MainActivity> scenario=ActivityScenario.launch(MainActivity.class)) {
            AtomicReference<WebView> holder=new AtomicReference<>(); scenario.onActivity(activity->holder.set(activity.getBridge().getWebView()));
            WebView view=holder.get(); long deadline=System.currentTimeMillis()+30000;
            while (!"true".equals(evaluate(view,"!!window.Capacitor?.Plugins?.MobileAgent"))) { assertTrue("Mobile UI did not initialize",System.currentTimeMillis()<deadline); Thread.sleep(100); }
            String api="window.Capacitor.Plugins.MobileAgent";
            JSONObject state=success(view,api+".getState()");
            assertTrue("Browsing is on after install",state.getBoolean("browsing")); assertFalse(state.getBoolean("files")); assertFalse(state.getBoolean("externalApps"));
            assertTrue(invoke(view,api+".browser({action:'new',url:'https://example.com/'})").has("error"));
            success(view,api+".setAccess({capability:'browsing',enabled:true})");
            assertEquals("notEligible",success(view,api+".declareAdult({isAdult:false})").getString("status"));
            assertTrue(invoke(view,api+".browser({action:'new',url:'https://example.com/'})").has("error"));
            assertEquals("eligible",success(view,api+".declareAdult({isAdult:true})").getString("status"));
            success(view,api+".viewport({x:0,y:160,width:320,height:240,visible:true})");
            JSONObject opened=success(view,api+".browser({action:'new',url:'https://example.com/'})");
            String tab=JSONObject.quote(opened.getJSONObject("tab").getString("id"));
            String script=JSONObject.quote("return {title:document.title,hasBridge:!!window.Capacitor||!!window.androidBridge};");
            JSONObject page=success(view,api+".browser({action:'evaluate',tabId:"+tab+",script:"+script+"})").getJSONObject("value");
            assertEquals("Example Domain",page.getString("title")); assertFalse(page.getBoolean("hasBridge"));
            AtomicReference<WebView> siteHolder = new AtomicReference<>();
            AtomicReference<Double> frameCssWidth = new AtomicReference<>();
            scenario.onActivity(activity -> {
                WebView site = findSiteView((View) view.getParent(), view);
                siteHolder.set(site);
                if (site != null) frameCssWidth.set((double) site.getWidth() / activity.getResources().getDisplayMetrics().density);
            });
            assertNotNull("The native website view is missing", siteHolder.get());
            assertTrue("The website must have usable space", frameCssWidth.get() > 0);
            JSONObject responsive = loadLayoutFixture(siteHolder.get(), "responsive", true);
            assertEquals("Responsive sites use the native frame width", frameCssWidth.get(), responsive.getDouble("width"), 2);
            assertEquals("Responsive sites keep text at normal scale", 1, responsive.getDouble("scale"), 0.02);
            JSONObject wide = loadLayoutFixture(siteHolder.get(), "legacy-wide", false);
            assertTrue("A fixed-width site must fit in overview instead of cutting off its right edge", wide.getDouble("width") + 2 >= wide.getDouble("right"));
            JSONObject restored = loadLayoutFixture(siteHolder.get(), "responsive-again", true);
            assertEquals("Navigating back to a responsive site restores normal readable scale", 1, restored.getDouble("scale"), 0.02);
            success(view,api+".setKey({provider:'anthropic',key:'qa-placeholder-not-a-real-provider-key'})");
            assertTrue(success(view,api+".getState()").getBoolean("hasKeyAnthropic"));
            assertEquals("AI connection changed. Start the task again to review sharing.",
                invoke(view,api+".requestModel({provider:'anthropic',route:'included',body:'{}',requestId:'test-included'})").getString("error"));
            // Saving a key no longer repeats the one-time age check, and the result survives.
            assertEquals("eligible",success(view,api+".getAgeEligibility()").getString("status"));
            assertTrue(InstrumentationRegistry.getInstrumentation().getTargetContext().getSharedPreferences("bullebrowser-mobile",0).getBoolean("ageVerified",false));
            assertFalse(invoke(view,api+".browser({action:'list'})").has("error"));
            success(view,api+".setKey({provider:'anthropic',key:''})");
            assertFalse(success(view,api+".getState()").getBoolean("hasKeyAnthropic"));
            assertEquals("AI connection changed. Start the task again to review sharing.",
                invoke(view,api+".requestModel({provider:'anthropic',route:'direct',body:'{}',requestId:'test-direct'})").getString("error"));
            success(view,api+".setAccess({capability:'browsing',enabled:false})");
            assertFalse("An explicit browsing choice is kept",success(view,api+".getState()").getBoolean("browsing"));
            assertTrue(invoke(view,api+".browser({action:'evaluate',tabId:"+tab+",script:'return document.title;'})").has("error"));
            success(view,api+".clearBrowserData()");
            success(view,api+".declareAdult({isAdult:true})");
            assertEquals(0,success(view,api+".browser({action:'list'})").getJSONArray("tabs").length());
        }
    }
}
