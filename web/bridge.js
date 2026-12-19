// 由宿主注入当前 WASM 内存和解码器。仅在导入期间访问线性内存，不持有跨帧指针。
(function (global) {
  "use strict";
  const width = {
    Vector2:2, Vector2i:2, Vector3:3, Vector3i:3, Vector4:4, Vector4i:4,
    Color:4, Rect2:4, Rect2i:4, Quaternion:4, Plane:4, Transform2D:6, AABB:6,
    Basis:9, Transform3D:12, Projection:16
  };
  const encode = str => {
    // 微信环境可能没有 TextEncoder。
    if (typeof TextEncoder === "function") return new TextEncoder().encode(str);
    const bytes = [];
    for (const ch of str) {
      const k = ch.codePointAt(0);
      if (k <= 127) bytes.push(k);
      else if (k <= 2047) bytes.push(192 | k >> 6,128 | k & 63);
      else if (k <= 65535) bytes.push(224 | k >> 12,128 | k >> 6 & 63,128 | k & 63);
      else bytes.push(240 | k >> 18,128 | k >> 12 & 63,128 | k >> 6 & 63,128 | k & 63);
    }
    return Uint8Array.from(bytes);
  };
  function finite(n) {
    if (!Number.isFinite(n)) throw new RangeError("Expected a finite scene value");
    return n;
  }
  function integer(n) {
    if (!Number.isSafeInteger(n)) throw new RangeError("Scene integer is outside the exact JS range");
    return n;
  }

  global.createGodotBindingHost = function(memory, decode) {
    let callback = null, schema = [], revision = 0, serial = 0, pending = null;
    let current = null, generation = 0;
    let resources = new Set();
    function reset() {
      // 重开或更换宿主时，旧回调中的批次和未完成请求都作废。
      generation++;
      pending = null;
    }
    const text = (p,n) => decode(new Uint8Array(memory(), p >>> 0, n));
    function request(code,id,args) {
      if (!callback || !current || current.failed || current.generation !== generation) return null;
      const batch = current.batch;
      current.batch = [];
      const outer = pending;
      const ticket = pending = {id: ++serial, result:null};
      try {
        callback(ticket.id,JSON.stringify([code,id,args,batch]));
        if (current.generation !== generation) return null;
        if (!ticket.result || ticket.result[0] === -1) current.failed = true;
        return ticket.result?.[0] === 1 ? ticket.result[1] : null;
      } finally {
        pending = current.generation === generation ? outer : null;
      }
    }
    function read(view,type,p,stride) {
      switch (type) {
        case "bool": return !!view.getUint8(p);
        case "int": return integer(view.getInt32(p+4,true)*4294967296+view.getUint32(p,true));
        case "float": return finite(view.getFloat64(p,true));
        case "String":
        case "StringName": return text(view.getUint32(p,true),view.getUint32(p+stride,true));
      }
      if (type === "Node" || resources.has(type)) return view.getUint32(p,true);
      if (!width[type]) throw new TypeError("Unsupported Godot parameter " + type);
      const values = [];
      for (let i=0;i<width[type];i++) values.push(type.endsWith("i") ?
        view.getInt32(p+4*i,true) : finite(view.getFloat32(p+4*i,true)));
      return values;
    }
    function write(type,p,value) {
      if (type === "void") return 1;
      const view = new DataView(memory());
      if (resources.has(type)) {
        if (!Number.isInteger(value) || value <= 0 || value > 0x7fffffff) return 0;
        view.setUint32(p,value,true);
        return 1;
      }
      switch (type) {
        case "bool": view.setUint8(p,value ? 1 : 0); break;
        case "int":
          view.setUint32(p,integer(value),true);
          view.setInt32(p+4,Math.floor(value/4294967296),true);
          break;
        case "float": view.setFloat64(p,finite(value),true); break;
        case "Node": view.setUint32(p,integer(value),true); break;
        case "String": {
          const bytes = encode(value);
          const capacity = view.getUint32(p+4,true);
          if (bytes.length <= capacity)
            new Uint8Array(view.buffer,view.getUint32(p,true),bytes.length).set(bytes);
          view.setInt32(p+8,bytes.length,true);
          break;
        }
        default: {
          if (!Array.isArray(value) || width[type] !== value.length) return 0;
          for (let i=0;i<value.length;i++) {
            if (type.endsWith("i")) view.setInt32(p+i*4,integer(value[i]),true);
            else view.setFloat32(p+i*4,finite(value[i]),true);
          }
        }
      }
      return 1;
    }
    function enqueue(command) {
      if (!current || current.failed || current.generation !== generation) return 0;
      current.batch.push(command);
      return 1;
    }
    return {
      reset,
      install(cb, methods, version) {
        reset();
        const api = JSON.parse(methods);
        // The minimal sample supplies just its method table. Hosts with 3D
        // resource tickets supply the complete generated manifest.
        schema = Array.isArray(api) ? api : api.methods;
        resources = new Set(Array.isArray(api) ? ["Texture2D","PackedScene","Mesh","AudioStream"] :
          api.types.filter(row => row && row[1] === "resource").map(row => row[0]));
        revision = Number(Array.isArray(api) ? version : api.revision);
        callback = cb;
      },
      reply(id,json) {
        if (!pending || id !== pending.id || pending.result !== null) return false;
        pending.result = JSON.parse(json);
        return true;
      },
      run(fn) {
        const previous = current;
        const scope = current = {batch:[],failed:false,generation};
        try {
          const value = fn();
          if (scope.generation !== generation) scope.failed = true;
          return JSON.stringify({value:scope.failed ? -2 : value,batch:scope.failed ? [] : scope.batch});
        } finally { current = previous; }
      },
      imports: {
        gd_protocol(version) { return callback && version === revision ? 1 : 0; },
        gd_lookup(owner,p,n,type) { return request(-9,owner,[type,text(p,n)]) || 0; },
        gd_label(id,p,n) { return enqueue(["text",id,text(p,n)]); },
        gd_flag(id,key,value) { return enqueue(["flag",id,key,value]); },
        gd_move(id,x,y) { return enqueue(["position",id,x,y]); },
        gd_scene(op,id,type,a,b) {
          return request(-op,id,op === 6 ? [type,text(a,b)] : [type,a,b]) || 0;
        },
        gd_call(id,op,args,result,stride) {
          const route = schema[op];
          if (!route || op < 1 || (stride !== 4 && stride !== 8)) return 0;
          try {
            const view = new DataView(memory());
            const params = route[2].map((type,i) => read(view,type,view.getUint32((args>>>0)+stride*i,true),stride));
            const value = request(op,id,params);
            if (value == null) return 0;
            return write(route[3],result>>>0,value);
          } catch (err) {
            if (err instanceof RangeError) return 0;
            throw err;
          }
        }
      }
    };
  };
})(globalThis);
