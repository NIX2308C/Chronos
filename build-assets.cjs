const fs=require("node:fs");
const read=p=>fs.readFileSync(p,"utf8");
const dir="web/assets/";
const student=read("web/student.html");
const config=student.match(/<script id="tailwind-config">([\s\S]*?)<\/script>/)[1];
fs.writeFileSync("tailwind.config.cjs",config.replace("tailwind.config =","module.exports =")+
  "\nmodule.exports.content=['./web/student.html','./web/*.js'];\nmodule.exports.plugins=[require('@tailwindcss/forms'),require('@tailwindcss/container-queries')];");
let css="";
for(const [id,family] of [["newsreader","Newsreader"],["schibsted-grotesk","Schibsted Grotesk"]]){
  const root="node_modules/@fontsource-variable/"+id+"/";
  for(const style of ["normal","italic"]){
    const file=id+"-latin-wght-"+style+".woff2";
    fs.copyFileSync(root+"files/"+file,dir+file);
    css+="@font-face{font-family:'"+family+"';font-style:"+style+";font-weight:100 900;font-display:swap;src:url("+file+") format('woff2')}\n";
  }
  fs.copyFileSync(root+"LICENSE",dir+id+"-LICENSE.txt");
}
const symbols="node_modules/material-symbols/";
fs.copyFileSync(symbols+"material-symbols-outlined.woff2",dir+"icons.woff2");
const license=fs.readdirSync(symbols).find(x=>/^licen[cs]e/i.test(x));
if(license)fs.copyFileSync(symbols+license,dir+"icons-LICENSE.txt");
css+="@font-face{font-family:'Material Symbols Outlined';font-weight:100 700;font-display:block;src:url(icons.woff2) format('woff2')}\n.material-symbols-outlined{font-family:'Material Symbols Outlined';font-weight:normal;font-style:normal;font-size:24px;line-height:1;display:inline-block;white-space:nowrap;letter-spacing:normal;text-transform:none;font-feature-settings:'liga'}";
fs.writeFileSync(dir+"fonts.css",css);
for(const name of ["student","login","teacherstats","teacherknowledge"]){
  const path="web/"+name+".html";
  const html=read(path).replace(/<link[^>]*https:\/\/fonts\.[^>]+>/g,"")
    .replace(/<script src="https:\/\/cdn\.tailwindcss\.com[^]*?<script id="tailwind-config">[^]*?<\/script>/,"")
    .replace("<head>",'<head><link rel="stylesheet" href="/assets/fonts.css">'+(name==="student"?'<link rel="stylesheet" href="/assets/utilities.css">':""));
  if(!html.includes("/assets/fonts.css")||html.includes("cdn.tailwindcss.com"))throw Error(path);
  fs.writeFileSync(path,html);
}
