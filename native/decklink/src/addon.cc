// ShowCue DeckLink output – a small Node-API addon over the Blackmagic DeckLink SDK.
//
// JS pushes BGRA frames (from an offscreen Electron window) at whatever rate it
// renders; the card's own clock pulls the newest frame for every output frame
// (repeating the last one if nothing new arrived), so output timing is always
// rock solid and never depends on the renderer.

#include <napi.h>
#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <map>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#if defined(_WIN32)
  #define NOMINMAX
  #include <windows.h>
  #include <oleauto.h>
  #include "DeckLinkAPI_h.h"
  #include "DeckLinkAPIVersion.h"
  typedef BOOL dlbool_t;
  typedef BSTR dlstring_t;
#else
  #include "DeckLinkAPI.h"
  #include "DeckLinkAPIVersion.h"
  typedef bool dlbool_t;
  #if defined(__APPLE__)
    typedef CFStringRef dlstring_t;
  #else
    typedef const char* dlstring_t;
  #endif
#endif
#ifndef STDMETHODCALLTYPE
  #define STDMETHODCALLTYPE
#endif

// ---------------------------------------------------------------- helpers
static std::string takeString(dlstring_t s) {
  std::string out;
  if (!s) return out;
#if defined(__APPLE__)
  CFIndex len = CFStringGetMaximumSizeForEncoding(CFStringGetLength(s), kCFStringEncodingUTF8) + 1;
  std::vector<char> buf(len);
  if (CFStringGetCString(s, buf.data(), len, kCFStringEncodingUTF8)) out = buf.data();
  CFRelease(s);
#elif defined(_WIN32)
  int n = WideCharToMultiByte(CP_UTF8, 0, s, -1, nullptr, 0, nullptr, nullptr);
  if (n > 0) { std::vector<char> buf(n); WideCharToMultiByte(CP_UTF8, 0, s, -1, buf.data(), n, nullptr, nullptr); out = buf.data(); }
  SysFreeString(s);
#else
  out = s;
  free((void*)s);
#endif
  return out;
}

static void ensureCom() {
#if defined(_WIN32)
  static thread_local bool done = false;
  if (!done) { CoInitializeEx(nullptr, COINIT_MULTITHREADED); done = true; } // ignores RPC_E_CHANGED_MODE
#endif
}

static IDeckLinkIterator* makeIterator() {
  ensureCom();
#if defined(_WIN32)
  IDeckLinkIterator* it = nullptr;
  if (CoCreateInstance(CLSID_CDeckLinkIterator, nullptr, CLSCTX_ALL, IID_IDeckLinkIterator, (void**)&it) != S_OK) return nullptr;
  return it;
#else
  return CreateDeckLinkIteratorInstance();
#endif
}

static IDeckLinkAPIInformation* makeApiInfo() {
  ensureCom();
#if defined(_WIN32)
  IDeckLinkAPIInformation* info = nullptr;
  if (CoCreateInstance(CLSID_CDeckLinkAPIInformation, nullptr, CLSCTX_ALL, IID_IDeckLinkAPIInformation, (void**)&info) != S_OK) return nullptr;
  return info;
#else
  return CreateDeckLinkAPIInformationInstance();
#endif
}

static std::string fourcc(uint32_t v) {
  char s[5] = { (char)((v >> 24) & 0xff), (char)((v >> 16) & 0xff), (char)((v >> 8) & 0xff), (char)(v & 0xff), 0 };
  return std::string(s);
}
static uint32_t fromFourcc(const std::string& s) {
  if (s.size() != 4) return 0;
  return ((uint32_t)(uint8_t)s[0] << 24) | ((uint32_t)(uint8_t)s[1] << 16) | ((uint32_t)(uint8_t)s[2] << 8) | (uint32_t)(uint8_t)s[3];
}

// Stable ids for a device, so each screen always goes to the same physical connector whatever order the
// driver lists devices in. Best first: the persistent id (survives reboots and re-plugging), then the
// topological id (the slot / port it's in, plus the sub-device on multi-output cards), then the
// driver's device handle. "<index>:<name>" (enumeration order) is only the last resort.
struct DevIds { std::string id, persistent, topological, handle, legacy; };
static DevIds deviceIds(IDeckLink* dl, int index, const std::string& name) {
  DevIds d;
  d.legacy = std::to_string(index) + ":" + name;
  IDeckLinkProfileAttributes* attr = nullptr;
  if (dl->QueryInterface(IID_IDeckLinkProfileAttributes, (void**)&attr) == S_OK && attr) {
    int64_t v = 0;
    if (attr->GetInt(BMDDeckLinkPersistentID, &v) == S_OK) d.persistent = "p" + std::to_string(v);
    int64_t topo = 0, sub = 0;
    if (attr->GetInt(BMDDeckLinkTopologicalID, &topo) == S_OK) {
      d.topological = "t" + std::to_string(topo);
      if (attr->GetInt(BMDDeckLinkSubDeviceIndex, &sub) == S_OK) d.topological += "." + std::to_string(sub);
    }
    dlstring_t h = nullptr;
    if (attr->GetString(BMDDeckLinkDeviceHandle, &h) == S_OK && h) { std::string hs = takeString(h); if (!hs.empty()) d.handle = "h" + hs; }
    attr->Release();
  }
  d.id = !d.persistent.empty() ? d.persistent : !d.topological.empty() ? d.topological : !d.handle.empty() ? d.handle : d.legacy;
  return d;
}
static bool idMatches(const DevIds& d, const std::string& want) {
  return want == d.id || (!d.persistent.empty() && want == d.persistent) || (!d.topological.empty() && want == d.topological) || (!d.handle.empty() && want == d.handle) || want == d.legacy;
}

struct ModeInfo { uint32_t id; std::string name; long width, height; double fps; int64_t duration, scale; bool interlaced, bgra; };

static bool supports(IDeckLinkOutput* out, BMDDisplayMode mode, BMDPixelFormat fmt) {
  dlbool_t ok = false;
  BMDDisplayMode actual = bmdModeUnknown;
  if (out->DoesSupportVideoMode(bmdVideoConnectionUnspecified, mode, fmt, bmdNoVideoOutputConversion, bmdSupportedVideoModeDefault, &actual, &ok) != S_OK) return false;
  return ok ? true : false;
}

static std::vector<ModeInfo> listModes(IDeckLinkOutput* out) {
  std::vector<ModeInfo> modes;
  IDeckLinkDisplayModeIterator* it = nullptr;
  if (out->GetDisplayModeIterator(&it) != S_OK || !it) return modes;
  IDeckLinkDisplayMode* m = nullptr;
  while (it->Next(&m) == S_OK && m) {
    ModeInfo mi;
    mi.id = (uint32_t)m->GetDisplayMode();
    dlstring_t nm = nullptr;
    if (m->GetName(&nm) == S_OK) mi.name = takeString(nm);
    mi.width = m->GetWidth(); mi.height = m->GetHeight();
    BMDTimeValue dur = 0; BMDTimeScale sc = 0;
    m->GetFrameRate(&dur, &sc);
    mi.duration = dur; mi.scale = sc;
    mi.fps = dur ? (double)sc / (double)dur : 0;
    BMDFieldDominance fd = m->GetFieldDominance();
    mi.interlaced = (fd == bmdLowerFieldFirst || fd == bmdUpperFieldFirst);
    bool yuv = supports(out, m->GetDisplayMode(), bmdFormat8BitYUV);
    mi.bgra = supports(out, m->GetDisplayMode(), bmdFormat8BitBGRA);
    if (yuv || mi.bgra) modes.push_back(mi);
    m->Release();
  }
  it->Release();
  return modes;
}

// ---------------------------------------------------------------- pixel work
// BGRA (any size) -> frame (output size) as BGRA or 8-bit 4:2:2 UYVY ('2vuy', Rec.709 video levels).
static void convertFrame(const uint8_t* src, int sw, int sh, int sstride, uint8_t* dst, int dw, int dh, int dstride, bool yuv) {
  // horizontal source index for each output column (nearest; exact when sizes match)
  std::vector<int> xmap(dw);
  for (int x = 0; x < dw; x++) xmap[x] = sw == dw ? x : std::min(sw - 1, (int)(((int64_t)x * sw + sw / 2) / dw));
  for (int y = 0; y < dh; y++) {
    int sy = sh == dh ? y : std::min(sh - 1, (int)(((int64_t)y * sh + sh / 2) / dh));
    const uint8_t* srow = src + (size_t)sy * sstride;
    uint8_t* drow = dst + (size_t)y * dstride;
    if (!yuv) {
      if (sw == dw) memcpy(drow, srow, (size_t)dw * 4);
      else for (int x = 0; x < dw; x++) memcpy(drow + x * 4, srow + xmap[x] * 4, 4);
      continue;
    }
    for (int x = 0; x + 1 < dw; x += 2) {
      const uint8_t* p0 = srow + xmap[x] * 4;
      const uint8_t* p1 = srow + xmap[x + 1] * 4;
      // BT.709, limited range: Y 16-235, Cb/Cr 16-240 (fixed point, /256)
      int b0 = p0[0], g0 = p0[1], r0 = p0[2], b1 = p1[0], g1 = p1[1], r1 = p1[2];
      int y0 = 16 + ((47 * r0 + 157 * g0 + 16 * b0 + 128) >> 8);
      int y1 = 16 + ((47 * r1 + 157 * g1 + 16 * b1 + 128) >> 8);
      int r = (r0 + r1) >> 1, g = (g0 + g1) >> 1, b = (b0 + b1) >> 1;
      int cb = 128 + ((-26 * r - 87 * g + 112 * b + 128) >> 8);
      int cr = 128 + ((112 * r - 102 * g - 10 * b + 128) >> 8);
      uint8_t* o = drow + x * 2;
      o[0] = (uint8_t)cb; o[1] = (uint8_t)y0; o[2] = (uint8_t)cr; o[3] = (uint8_t)y1;
    }
  }
}

static void fillBlack(uint8_t* dst, int w, int h, int stride, bool yuv) {
  for (int y = 0; y < h; y++) {
    uint8_t* row = dst + (size_t)y * stride;
    if (!yuv) { memset(row, 0, (size_t)w * 4); for (int x = 0; x < w; x++) row[x * 4 + 3] = 255; }
    else for (int x = 0; x + 1 < w; x += 2) { uint8_t* o = row + x * 2; o[0] = 128; o[1] = 16; o[2] = 128; o[3] = 16; }
  }
}

// ---------------------------------------------------------------- output
class Output : public IDeckLinkVideoOutputCallback {
 public:
  IDeckLink* device = nullptr;
  IDeckLinkOutput* out = nullptr;
  std::vector<IDeckLinkMutableVideoFrame*> frames;
  ModeInfo mode{};
  bool yuv = false;
  int32_t rowBytes = 0;
  BMDTimeValue nextTime = 0;
  std::atomic<uint64_t> completed{0}, late{0}, dropped{0}, pushed{0}, shown{0};
  std::atomic<bool> running{false};
  std::atomic<ULONG> refs{1};
  // triple buffer: producer (JS) writes spare, swaps into pending; consumer (card) swaps pending into current
  std::mutex lock;
  std::vector<uint8_t> spare, pending, current;
  int pw = 0, ph = 0, ps = 0;  // pending size
  int cw = 0, ch = 0, cs = 0;  // current size
  bool hasNew = false;

  HRESULT STDMETHODCALLTYPE QueryInterface(REFIID, LPVOID* ppv) override { if (ppv) *ppv = nullptr; return E_NOINTERFACE; }
  ULONG STDMETHODCALLTYPE AddRef() override { return ++refs; }
  ULONG STDMETHODCALLTYPE Release() override { ULONG n = --refs; if (n == 0) delete this; return n; }

  bool fill(IDeckLinkMutableVideoFrame* f) {
    IDeckLinkVideoBuffer* buf = nullptr;
    if (f->QueryInterface(IID_IDeckLinkVideoBuffer, (void**)&buf) != S_OK || !buf) return false;
    bool ok = false;
    if (buf->StartAccess(bmdBufferAccessWrite) == S_OK) {
      void* bytes = nullptr;
      if (buf->GetBytes(&bytes) == S_OK && bytes) {
        {
          std::lock_guard<std::mutex> g(lock);
          if (hasNew) { std::swap(pending, current); cw = pw; ch = ph; cs = ps; hasNew = false; shown++; }
        }
        if (!current.empty() && cw > 0 && ch > 0) convertFrame(current.data(), cw, ch, cs, (uint8_t*)bytes, (int)mode.width, (int)mode.height, rowBytes, yuv);
        else fillBlack((uint8_t*)bytes, (int)mode.width, (int)mode.height, rowBytes, yuv);
        ok = true;
      }
      buf->EndAccess(bmdBufferAccessWrite);
    }
    buf->Release();
    return ok;
  }

  void scheduleNext(IDeckLinkMutableVideoFrame* f) {
    fill(f);
    out->ScheduleVideoFrame(f, nextTime, (BMDTimeValue)mode.duration, (BMDTimeScale)mode.scale);
    nextTime += mode.duration;
  }

  HRESULT STDMETHODCALLTYPE ScheduledFrameCompleted(IDeckLinkVideoFrame* done, BMDOutputFrameCompletionResult result) override {
    completed++;
    if (result == bmdOutputFrameDisplayedLate) late++;
    else if (result == bmdOutputFrameDropped) dropped++;
    if (!running || result == bmdOutputFrameFlushed) return S_OK;
    // reuse the frame that just finished for the next slot
    for (auto* f : frames) if ((IDeckLinkVideoFrame*)f == done) { scheduleNext(f); break; }
    return S_OK;
  }
  HRESULT STDMETHODCALLTYPE ScheduledPlaybackHasStopped() override { return S_OK; }

  std::string start(IDeckLink* dl, uint32_t modeId) {
    device = dl; device->AddRef();
    if (device->QueryInterface(IID_IDeckLinkOutput, (void**)&out) != S_OK || !out) return "This device can't output video (or Desktop Video is older than 16.6 – please update it).";
    bool found = false;
    for (auto& m : listModes(out)) if (m.id == modeId) { mode = m; found = true; break; }
    if (!found) return "That video mode isn't available on this device.";
    yuv = !mode.bgra;
    BMDPixelFormat fmt = yuv ? bmdFormat8BitYUV : bmdFormat8BitBGRA;
    if (out->RowBytesForPixelFormat(fmt, (int32_t)mode.width, &rowBytes) != S_OK) return "Couldn't size the video frames.";
    if (out->EnableVideoOutput((BMDDisplayMode)mode.id, bmdVideoOutputFlagDefault) != S_OK) return "The device is busy (another app may be using it) or the mode isn't supported.";
    for (int i = 0; i < 5; i++) {
      IDeckLinkMutableVideoFrame* f = nullptr;
      if (out->CreateVideoFrame((int32_t)mode.width, (int32_t)mode.height, rowBytes, fmt, bmdFrameFlagDefault, &f) != S_OK || !f) return "Couldn't create video frames.";
      frames.push_back(f);
    }
    out->SetScheduledFrameCompletionCallback(this);
    running = true;
    nextTime = 0;
    for (auto* f : frames) scheduleNext(f);   // preroll
    if (out->StartScheduledPlayback(0, (BMDTimeScale)mode.scale, 1.0) != S_OK) { running = false; return "Couldn't start playback on the device."; }
    return "";
  }

  void push(const uint8_t* data, int w, int h, int stride) {
    size_t need = (size_t)stride * h;
    if (spare.size() != need) spare.resize(need);
    memcpy(spare.data(), data, need);
    std::lock_guard<std::mutex> g(lock);
    std::swap(spare, pending);
    pw = w; ph = h; ps = stride; hasNew = true;
    pushed++;
  }

  void stop() {
    if (out) {
      if (running) { running = false; BMDTimeValue actual = 0; out->StopScheduledPlayback(0, &actual, 0); }
      out->SetScheduledFrameCompletionCallback(nullptr);
      out->DisableVideoOutput();
    }
    for (auto* f : frames) f->Release();
    frames.clear();
    if (out) { out->Release(); out = nullptr; }
    if (device) { device->Release(); device = nullptr; }
  }
};

static std::map<int, Output*> outputs;
static int nextHandle = 1;

// ---------------------------------------------------------------- JS API
static Napi::Value Info(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Object o = Napi::Object::New(env);
  IDeckLinkAPIInformation* api = makeApiInfo();
  o.Set("driver", Napi::Boolean::New(env, api != nullptr));
  if (api) {
    int64_t v = 0;
    if (api->GetInt(BMDDeckLinkAPIVersion, &v) == S_OK) {
      // 0xMMmmpp00
      o.Set("version", Napi::String::New(env, std::to_string((v >> 24) & 0xff) + "." + std::to_string((v >> 16) & 0xff) + "." + std::to_string((v >> 8) & 0xff)));
      o.Set("versionNumber", Napi::Number::New(env, (double)v));
    }
    api->Release();
  }
  o.Set("sdk", Napi::String::New(env, BLACKMAGIC_DECKLINK_API_VERSION_STRING));
  return o;
}

static Napi::Value Devices(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Array arr = Napi::Array::New(env);
  IDeckLinkIterator* it = makeIterator();
  if (!it) return arr;
  IDeckLink* dl = nullptr;
  int index = 0, n = 0;
  while (it->Next(&dl) == S_OK && dl) {
    dlstring_t s = nullptr;
    std::string name, model;
    if (dl->GetDisplayName(&s) == S_OK) name = takeString(s);
    s = nullptr;
    if (dl->GetModelName(&s) == S_OK) model = takeString(s);
    Napi::Object d = Napi::Object::New(env);
    d.Set("index", index);
    DevIds ids = deviceIds(dl, index, name);
    d.Set("id", ids.id);
    d.Set("persistentId", ids.persistent);
    d.Set("topologicalId", ids.topological);
    d.Set("handle", ids.handle);
    d.Set("legacyId", ids.legacy);
    d.Set("name", name);
    d.Set("model", model);
    IDeckLinkOutput* out = nullptr;
    Napi::Array modes = Napi::Array::New(env);
    if (dl->QueryInterface(IID_IDeckLinkOutput, (void**)&out) == S_OK && out) {
      int k = 0;
      for (auto& m : listModes(out)) {
        Napi::Object mo = Napi::Object::New(env);
        mo.Set("id", fourcc(m.id));
        mo.Set("name", m.name);
        mo.Set("width", (double)m.width);
        mo.Set("height", (double)m.height);
        mo.Set("fps", m.fps);
        mo.Set("interlaced", m.interlaced);
        mo.Set("bgra", m.bgra);
        modes.Set(k++, mo);
      }
      out->Release();
      d.Set("output", true);
    } else d.Set("output", false);
    d.Set("modes", modes);
    for (auto& kv : outputs) if (kv.second->device == dl) d.Set("inUse", true);
    arr.Set(n++, d);
    dl->Release();
    index++;
  }
  it->Release();
  return arr;
}

static Napi::Value Open(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 2 || !info[0].IsString() || !info[1].IsString()) { Napi::TypeError::New(env, "open(deviceId, modeId)").ThrowAsJavaScriptException(); return env.Null(); }
  std::string want = info[0].As<Napi::String>().Utf8Value();
  uint32_t modeId = fromFourcc(info[1].As<Napi::String>().Utf8Value());
  IDeckLinkIterator* it = makeIterator();
  if (!it) { Napi::Error::New(env, "Blackmagic Desktop Video isn't installed.").ThrowAsJavaScriptException(); return env.Null(); }
  IDeckLink* dl = nullptr, *match = nullptr;
  int index = 0;
  while (it->Next(&dl) == S_OK && dl) {
    dlstring_t s = nullptr; std::string name;
    if (dl->GetDisplayName(&s) == S_OK) name = takeString(s);
    if (!match && idMatches(deviceIds(dl, index, name), want)) { match = dl; match->AddRef(); }
    dl->Release();
    index++;
  }
  it->Release();
  if (!match) { Napi::Error::New(env, "That DeckLink device isn't connected.").ThrowAsJavaScriptException(); return env.Null(); }
  Output* o = new Output();
  std::string err = o->start(match, modeId);
  match->Release();
  if (!err.empty()) { o->stop(); o->Release(); Napi::Error::New(env, err).ThrowAsJavaScriptException(); return env.Null(); }
  int h = nextHandle++;
  outputs[h] = o;
  Napi::Object r = Napi::Object::New(env);
  r.Set("handle", h);
  r.Set("width", (double)o->mode.width);
  r.Set("height", (double)o->mode.height);
  r.Set("fps", o->mode.fps);
  r.Set("pixelFormat", o->yuv ? "8-bit YUV" : "8-bit BGRA");
  return r;
}

static Napi::Value Push(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  if (info.Length() < 5 || !info[1].IsBuffer()) return Napi::Boolean::New(env, false);
  auto f = outputs.find(info[0].As<Napi::Number>().Int32Value());
  if (f == outputs.end()) return Napi::Boolean::New(env, false);
  Napi::Buffer<uint8_t> buf = info[1].As<Napi::Buffer<uint8_t>>();
  int w = info[2].As<Napi::Number>().Int32Value(), h = info[3].As<Napi::Number>().Int32Value(), stride = info[4].As<Napi::Number>().Int32Value();
  if (w <= 0 || h <= 0 || stride < w * 4 || buf.Length() < (size_t)stride * h) return Napi::Boolean::New(env, false);
  f->second->push(buf.Data(), w, h, stride);
  return Napi::Boolean::New(env, true);
}

static Napi::Value Status(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  auto f = outputs.find(info[0].As<Napi::Number>().Int32Value());
  if (f == outputs.end()) return env.Null();
  Output* o = f->second;
  Napi::Object r = Napi::Object::New(env);
  uint32_t buffered = 0;
  if (o->out) o->out->GetBufferedVideoFrameCount(&buffered);
  r.Set("running", o->running.load());
  r.Set("frames", (double)o->completed.load());
  r.Set("late", (double)o->late.load());
  r.Set("dropped", (double)o->dropped.load());
  r.Set("pushed", (double)o->pushed.load());
  r.Set("newFramesShown", (double)o->shown.load());
  r.Set("buffered", (double)buffered);
  return r;
}

static Napi::Value Close(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  auto f = outputs.find(info[0].As<Napi::Number>().Int32Value());
  if (f == outputs.end()) return Napi::Boolean::New(env, false);
  f->second->stop();
  f->second->Release();
  outputs.erase(f);
  return Napi::Boolean::New(env, true);
}

static void Cleanup(void*) { for (auto& kv : outputs) { kv.second->stop(); kv.second->Release(); } outputs.clear(); }

// Test hook: run the pixel conversion on its own (no hardware needed).
static Napi::Value Convert(const Napi::CallbackInfo& info) {
  Napi::Env env = info.Env();
  Napi::Buffer<uint8_t> src = info[0].As<Napi::Buffer<uint8_t>>();
  int sw = info[1].As<Napi::Number>().Int32Value(), sh = info[2].As<Napi::Number>().Int32Value();
  int dw = info[3].As<Napi::Number>().Int32Value(), dh = info[4].As<Napi::Number>().Int32Value();
  bool yuv = info[5].As<Napi::Boolean>().Value();
  int dstride = yuv ? dw * 2 : dw * 4;
  Napi::Buffer<uint8_t> dst = Napi::Buffer<uint8_t>::New(env, (size_t)dstride * dh);
  convertFrame(src.Data(), sw, sh, sw * 4, dst.Data(), dw, dh, dstride, yuv);
  return dst;
}

static Napi::Object Init(Napi::Env env, Napi::Object exports) {
  exports.Set("info", Napi::Function::New(env, Info));
  exports.Set("devices", Napi::Function::New(env, Devices));
  exports.Set("open", Napi::Function::New(env, Open));
  exports.Set("push", Napi::Function::New(env, Push));
  exports.Set("status", Napi::Function::New(env, Status));
  exports.Set("close", Napi::Function::New(env, Close));
  exports.Set("_convert", Napi::Function::New(env, Convert));
  napi_add_env_cleanup_hook(env, Cleanup, nullptr);
  return exports;
}

NODE_API_MODULE(showcue_decklink, Init)
