import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import Fastify from "fastify";
import { registerAssetRoutes, type AssetRecord, type AssetStore } from "../apps/api/src/assets.js";
import type { AuthStore, AuthUser } from "../apps/api/src/auth.js";
import type { LocalObjectStorage } from "../apps/api/src/storage-local.js";

const origin="https://jansee.example";
const token="a".repeat(43);
const user:AuthUser={id:"user-123",email:"creator@example.com",displayName:"Creator",createdAt:new Date()};
function stores() {
 const auth:AuthStore={
  async createUser(){return user;},async findUserByEmail(){return null;},
  async createSession(){},async findSession(hash){return hash===createHash("sha256").update(token).digest("hex")?{user,expiresAt:new Date(Date.now()+60_000)}:null;},
  async revokeSession(){},
 };
 const saved=new Map<string,Buffer>(); let inserted:AssetRecord[]=[];
 const storage:LocalObjectStorage={
  async putFile(key,path){saved.set(key,await readFile(path));return {sizeBytes:saved.get(key)!.length};},
  async getFilePath(){throw new Error("not used");},
  async deleteObject(key){saved.delete(key);},
  async deleteExpired(){return 0;},
 };
 const assetStore:AssetStore={async createAssets(_userId,assets){inserted=assets;}};
 return {auth,storage,assetStore,saved,get inserted(){return inserted;}};
}
function multipart(file:Buffer,filename="sample.png",mime="image/png") {
 const boundary="----jansee-v4-test-boundary";
 const head=Buffer.from("--"+boundary+"\r\nContent-Disposition: form-data; name=\"files\"; filename=\""+filename+"\"\r\nContent-Type: "+mime+"\r\n\r\n");
 const tail=Buffer.from("\r\n--"+boundary+"--\r\n");
 return {boundary,payload:Buffer.concat([head,file,tail])};
}
function pngHeader(){return Buffer.from([137,80,78,71,13,10,26,10,0,0,0,0]);}

test("asset upload requires an authenticated session",async()=>{
 const s=stores(),app=Fastify();
 registerAssetRoutes(app,{authStore:s.auth,assetStore:s.assetStore,storage:s.storage,allowedOrigins:[origin]});
 try { const form=multipart(pngHeader()); const response=await app.inject({method:"POST",url:"/api/v1/assets",headers:{origin,"content-type":"multipart/form-data; boundary="+form.boundary},payload:form.payload}); assert.equal(response.statusCode,401); }
 finally {await app.close();}
});

test("authenticated upload validates file signature, stores privately and records owner-bound asset metadata",async()=>{
 const s=stores(),app=Fastify();
 registerAssetRoutes(app,{authStore:s.auth,assetStore:s.assetStore,storage:s.storage,allowedOrigins:[origin],production:false});
 try {
  const form=multipart(pngHeader(),"../../product.png","application/octet-stream");
  const response=await app.inject({method:"POST",url:"/api/v1/assets",headers:{origin,cookie:"jansee_session="+token,"content-type":"multipart/form-data; boundary="+form.boundary},payload:form.payload});
  assert.equal(response.statusCode,201,response.body);
  const asset=response.json().assets[0];
  assert.equal(asset.mediaType,"image"); assert.equal(asset.mimeType,"image/png"); assert.equal(asset.status,"uploaded");
  assert.equal(s.inserted.length,1); assert.equal(s.inserted[0]!.originalName,"product.png");
  assert.equal(s.inserted[0]!.storageKey,"users/user-123/"+asset.assetId);
  assert.equal(s.saved.size,1);
 } finally {await app.close();}
});

test("asset upload rejects a file with an unknown signature",async()=>{
 const s=stores(),app=Fastify();
 registerAssetRoutes(app,{authStore:s.auth,assetStore:s.assetStore,storage:s.storage,allowedOrigins:[origin],production:false});
 try {
  const form=multipart(Buffer.from("this is not an image"),"fake.png","image/png");
  const response=await app.inject({method:"POST",url:"/api/v1/assets",headers:{origin,cookie:"jansee_session="+token,"content-type":"multipart/form-data; boundary="+form.boundary},payload:form.payload});
  assert.equal(response.statusCode,415); assert.equal(response.json().error.code,"UNSUPPORTED_FILE"); assert.equal(s.saved.size,0); assert.equal(s.inserted.length,0);
 } finally {await app.close();}
});

test("asset upload rejects untrusted origins",async()=>{
 const s=stores(),app=Fastify();
 registerAssetRoutes(app,{authStore:s.auth,assetStore:s.assetStore,storage:s.storage,allowedOrigins:[origin],production:false});
 try { const form=multipart(pngHeader()); const response=await app.inject({method:"POST",url:"/api/v1/assets",headers:{origin:"https://evil.example",cookie:"jansee_session="+token,"content-type":"multipart/form-data; boundary="+form.boundary},payload:form.payload}); assert.equal(response.statusCode,403); }
 finally {await app.close();}
});

test("storage objects are rolled back when the asset database transaction fails",async()=>{
 const s=stores(),app=Fastify();
 const failingStore:AssetStore={async createAssets(){throw new Error("database unavailable");}};
 registerAssetRoutes(app,{authStore:s.auth,assetStore:failingStore,storage:s.storage,allowedOrigins:[origin]});
 try {
  const form=multipart(pngHeader());
  const response=await app.inject({method:"POST",url:"/api/v1/assets",headers:{origin,cookie:"jansee_session="+token,"content-type":"multipart/form-data; boundary="+form.boundary},payload:form.payload});
  assert.equal(response.statusCode,500);
  assert.equal(s.saved.size,0);
 } finally {await app.close();}
});
