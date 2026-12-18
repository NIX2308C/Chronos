async function transfer(path,body,report){
  const token=await Chronos.idToken();
  if(!token)throw Error("Sign in again.");
  return new Promise((resolve,reject)=>{
    const xhr=new XMLHttpRequest();
    xhr.open("POST",Chronos.BASE+path);
    xhr.setRequestHeader("Authorization","Bearer "+token);
    xhr.upload.onprogress=e=>{if(e.lengthComputable)report("Uploading "+Math.round(100*e.loaded/e.total)+"%");};
    xhr.upload.onload=()=>report("Processing");
    xhr.onerror=xhr.onabort=()=>reject(Error("Upload interrupted."));
    xhr.onload=()=>resolve(new Response(xhr.responseText,{status:xhr.status}));
    xhr.send(body);
  });
}
