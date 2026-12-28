"""Rebuild with Python 3 and ReportLab. Uses only standard PDF fonts."""
from pathlib import Path
from math import atan2, sin, cos
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor

W, H = 1060, 736
pdf = Canvas(str(Path(__file__).with_name('trust-boundaries.pdf')),
             pagesize=(W, H), invariant=1)
pdf.setTitle('CampusOps | Trust boundaries and data flows')
pdf.setAuthor('SE 4462 | Team 01')
navy, teal, slate = '#132e44', '#006f67', '#436073'
pale, rule, white, accent = '#eff6f6', '#bbd1d6', '#ffffff', '#a84320'

def label(x, y, text, size=12, color=navy, bold=False, right=False):
    pdf.setFillColor(HexColor(color))
    pdf.setFont('Helvetica-Bold' if bold else 'Helvetica', size)
    (pdf.drawRightString if right else pdf.drawString)(x, H-y, text)

def rect(x,y,w,h,color):
    pdf.setFillColor(HexColor(color))
    pdf.rect(x,H-y-h,w,h,fill=1,stroke=0)

def line(points, color=slate, dashed=False, width=1.3):
    pdf.setStrokeColor(HexColor(color))
    pdf.setLineWidth(width)
    pdf.setDash([4, 4] if dashed else [])
    for (x,y),(a,b) in zip(points,points[1:]):
        pdf.line(x,H-y,a,H-b)
    pdf.setDash([])

def arrow(*points, color=slate):
    line(points, color, width=1.65)
    (a,b),(x,y) = points[-2:]
    d = atan2(y-b,x-a)
    line([(x-7*cos(d-0.52),y-7*sin(d-0.52)),(x,y),
          (x-7*cos(d+0.52),y-7*sin(d+0.52))],color,width=1.65)

def node(x,y,name,detail,w=150,main=False):
    rect(x,y,w,56,navy if main else white)
    rect(x,y,3,56,teal)
    if not main:
        line([(x+3,y),(x+w,y),(x+w,y+56),(x+3,y+56)],rule,False,0.9)
    label(x+12,y+22,name,14,white if main else navy,True)
    label(x+12,y+41,detail,10.5,'#d0eeed' if main else slate)

rect(0,0,W,6,teal)
label(38,35,'SE 4462    /    TEAM 01    /    PACK A',11,teal,True)
label(1022,35,'EQUIPMENT AND ROOM OPERATIONS',10,slate,True,True)
label(38,74,'CampusOps trust boundaries',30,navy,True)
label(38,99,'The proxy publishes one loopback port. All ten services share the same Docker bridge.',14,slate)

rect(213,121,809,360,pale)
label(38,147,'LOCAL HOST',10,accent,True)
label(236,147,'DOCKER COMPOSE    /    campusops_net',10,teal,True)
label(1000,147,'Arrows show selected requests, jobs and writes.',10,slate,False,True)
line([(204,121),(204,481)],accent,True)
node(38,257,'Browser','127.0.0.1:8080',139)
node(236,257,'proxy','HTTP routing  /  8080',143,True)
node(431,172,'web','Static UI  /  4173')
node(431,257,'api','REST + GraphQL  /  3000',150,True)
node(639,172,'queue','Redis  /  6379')
node(846,172,'worker','Background jobs')
node(639,257,'postgres','Persistent state  /  5432',150,True)
node(846,257,'internal-service','Internal HTTP  /  3005')
node(431,394,'agent-service','Agent runs  /  3008')
node(639,394,'fake-llm','Local model  /  3007')
node(846,394,'collector','Local events  /  3006')

arrow((177,285),(236,285),color=accent)
arrow((307,257),(307,200),(431,200))
arrow((379,285),(431,285))
arrow((559,257),(559,244),(608,244),(608,200),(639,200),color=teal)
arrow((789,200),(846,200),color=teal)
arrow((581,285),(639,285))
arrow((846,215),(815,215),(815,285),(789,285))
arrow((921,228),(921,257))
arrow((506,313),(506,394),color=teal)
arrow((581,422),(639,422),color=teal)
arrow((559,394),(559,351),(714,351),(714,313))
arrow((569,313),(569,332),(815,332),(815,422),(846,422))
label(248,353,'01   Host boundary',12,accent,True)
label(248,374,'Only the proxy maps a port',11,slate)
label(248,389,'to the host by default.',11,slate)
label(648,377,'Agent state',10,slate)
label(836,350,'Event delivery',10,slate)
label(38,516,'Control points and verification',18,navy,True)
line([(38,532),(1022,532)],rule)
rows=[
 ('01','Client to proxy','Check the published address and the pack identity.','Compose port mapping and proxy health'),
 ('02','API to database','Bind each change to the signed-in user and tenant.','sessions, domain_records, record_notes'),
 ('03','Queue to worker','Check job ownership and the persisted result together.','async_jobs, artifacts, audit_logs'),
 ('04','Agent to model','Compare the run with any recorded side effects.','agent_runs, audit_logs, collector events')]
for i,(no,title,goal,proof) in enumerate(rows):
    y=557+i*34
    label(38,y,no,11,teal,True)
    label(74,y,title,12,navy,True)
    label(257,y,goal,11.5,slate)
    label(681,y,proof,11.5,navy)
    line([(38,y+10),(1022,y+10)],rule,False,0.7)
label(38,707,'Sources    /    application/compose.yaml    +    application/db/schema.sql    +    application/tests/smoke.mjs',10,slate)
label(1022,707,'01   /   01',10,teal,True,True)
pdf.showPage()
pdf.save()
