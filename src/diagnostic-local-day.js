'use strict';
// Local host calendar day, including DST boundaries; never UTC date slicing.
function localDay(now=new Date()){
 const d=new Date(now),start=new Date(d.getFullYear(),d.getMonth(),d.getDate()),end=new Date(d.getFullYear(),d.getMonth(),d.getDate()+1);
 if(!Number.isFinite(start.getTime()))throw Error('Invalid diagnostics export date.');
 return {start:start.getTime(),end:end.getTime(),date:[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-'),timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'local',offsetMinutes:-d.getTimezoneOffset()};
}
function includes(day,stamp){
 if(!day||typeof stamp!=='string'||!/^\d{4}-\d{2}-\d{2}T/.test(stamp))return false;
 const t=Date.parse(stamp);return Number.isFinite(t)&&t>=day.start&&t<day.end;
}
function datedLines(day,text){
 return String(text||'').split(/\r?\n/).filter(line=>includes(day,line.match(/^\[?(\d{4}-\d{2}-\d{2}T[^\s|\]]+)/)?.[1])).join('\n');
}
module.exports={localDay,includes,datedLines};
