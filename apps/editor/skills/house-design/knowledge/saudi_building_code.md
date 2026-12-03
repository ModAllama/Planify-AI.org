# saudi_building_code (HARD LIMITS) / الكود السعودي

STATUS: NO VERIFIED CODE VALUES LOADED YET. This file is a placeholder the owner fills with numbers from the official Saudi Building Code or the local municipality rules. Until then the agent must not state any value as "code".
الحالة: لم تُضف قيم رسمية بعد. أضف هنا الأرقام من الكود السعودي أو اشتراطات الأمانة، وبعدها بس الـ agent يقدر يقول "حسب الكود".

How to fill it: one rule per line, each with its source (document, section). Example format:
- setback_front_m: <value> (source: <document, section>)
- min_bedroom_area_m2: <value> (source: ...)
- min_corridor_width_m: <value> (source: ...)

Working assumptions used until then (NOT code, from the tools in this project):
- 1.5 m kept free inside the lot on every side.
- Rooms total at most 55% of the lot area.
- Hall width about 1.2 to 1.5 m.
