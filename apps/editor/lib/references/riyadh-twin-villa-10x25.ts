// Reference plan (agent-dev-66). Data only. Traced by hand, approximate.
export const REF = {
 "schema": "planify-reference/1",
 "id": "riyadh-twin-villa-10x25",
 "title_ar": "فيلا من زوج فلل متماثلة (ملف 20 × 25 م)",
 "source": {
  "file": "user-supplied permit drawing",
  "permission": "the user stated in chat on 2026-12-02 that he has permission to use it; not verified by us"
 },
 "units": "m",
 "axes": "x east from the west plot edge; y north from the street edge; street on the south",
 "plot": {
  "width": 10,
  "depth": 25,
  "street_side": "S",
  "street_width": 10,
  "neighbors": [
   "N",
   "E",
   "W"
  ]
 },
 "mirrored": true,
 "floors": [
  {
   "id": "G",
   "name_ar": "الدور الأرضي",
   "rooms": [
    {
     "id": "parking",
     "kind": "parking",
     "name_ar": "موقف سيارات",
     "rect": [
      0.3,
      0.2,
      4.7,
      5.5
     ],
     "area": 23.3,
     "confidence": "read"
    },
    {
     "id": "entry",
     "kind": "entrance",
     "name_ar": "مدخل",
     "rect": [
      4.8,
      0.2,
      9.5,
      5.5
     ],
     "area": 24.9,
     "confidence": "estimated"
    },
    {
     "id": "mens",
     "kind": "mens_majlis",
     "name_ar": "مجلس رجال",
     "rect": [
      0.3,
      6.0,
      5.3,
      10.2
     ],
     "area": 21.0,
     "confidence": "read"
    },
    {
     "id": "stairs",
     "kind": "stairs",
     "name_ar": "درج",
     "rect": [
      5.3,
      6.0,
      7.9,
      10.2
     ],
     "area": 10.9,
     "confidence": "estimated"
    },
    {
     "id": "bath_a",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      0.3,
      10.2,
      2.4,
      12.0
     ],
     "area": 3.8,
     "confidence": "estimated"
    },
    {
     "id": "hall",
     "kind": "hall",
     "name_ar": "ممر",
     "rect": [
      2.4,
      10.2,
      7.9,
      12.0
     ],
     "area": 9.9,
     "confidence": "uncertain"
    },
    {
     "id": "bed_a",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      0.3,
      12.0,
      4.5,
      15.7
     ],
     "area": 15.5,
     "confidence": "read"
    },
    {
     "id": "bed_b",
     "kind": "bedroom",
     "name_ar": "غرفة نوم",
     "rect": [
      4.5,
      12.0,
      8.3,
      15.7
     ],
     "area": 14.1,
     "confidence": "read"
    },
    {
     "id": "bath_b",
     "kind": "bathroom",
     "name_ar": "حمام",
     "rect": [
      8.3,
      12.0,
      9.5,
      15.7
     ],
     "area": 4.4,
     "confidence": "estimated"
    },
    {
     "id": "living",
     "kind": "living",
     "name_ar": "صالة ماشية",
     "rect": [
      0.3,
      17.2,
      4.8,
      23.5
     ],
     "area": 28.4,
     "confidence": "read"
    },
    {
     "id": "kitchen",
     "kind": "kitchen",
     "name_ar": "مطبخ",
     "rect": [
      5.0,
      17.2,
      9.5,
      23.5
     ],
     "area": 28.4,
     "confidence": "read"
    }
   ]
  }
 ],
 "read_notes": [
  "One villa of a mirrored pair on a 20 x 25 plot. The other is its mirror.",
  "Rough: read from small renders, sizes only roughly match the printed labels. Use as a hint for proportion and order of rooms."
 ]
} as const
