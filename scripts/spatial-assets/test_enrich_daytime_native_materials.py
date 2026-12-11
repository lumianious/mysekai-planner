import unittest

from enrich_daytime_native_materials import compact_native_material, pinned_inventory, unique_model_rows


class DaytimeNativeMaterialTests(unittest.TestCase):
    def test_pinned_catalogue_deduplicates_shared_models(self):
        baseline, inventory = pinned_inventory()
        rows, ids_by_path = unique_model_rows(inventory)

        self.assertEqual(baseline["assetVersion"], "7.1.0.110")
        self.assertEqual(len([row for row in inventory["rows"] if row.get("model")]), 1491)
        self.assertEqual(len(rows), 1474)
        self.assertEqual(sum(len(ids) for ids in ids_by_path.values()), 1491)
        self.assertTrue(any(len(ids) > 1 for ids in ids_by_path.values()))

    def test_compact_metadata_uses_exact_material_and_texture_names_and_reports_hash_changes(self):
        material = {
            "name": "lamp_base",
            "extras": {"unity": {
                "shader": "Mysekai/Fixture/Basic",
                "renderQueue": 2065,
                "keywords": {"valid": ["_USE_ALPHA_CLIP", "_RECEIVE_SHADOWS_OFF", "_UNUSED"]},
                "textures": {
                    "_MainTex": {"texture": 1, "scale": [1, 1], "offset": [0, 0]},
                    "_EmissionMaskTex": {"texture": 0, "scale": [1, 1], "offset": [0, 0]},
                },
                "floats": {
                    "_UseAlphaClip": 1,
                    "_AlphaClip": 0.5,
                    "_EmissionIntensity": 1,
                    "_UnusedShaderFloat": 9,
                },
            }},
        }
        texture_images = {
            0: {"name": "lamp_emission", "uri": "texture/0.png", "sha256": "native-emission"},
            1: {"name": "lamp_base", "uri": "texture/1.png", "sha256": "same-base"},
        }
        legacy_material = {"name": "lamp_base", "texture": "lamp_base.png"}
        legacy_textures = {
            "lamp_base.png": {"file": "lamp_base.png", "sha256": "same-base"},
            "lamp_emission.png": {"file": "lamp_emission.png", "sha256": "legacy-emission"},
        }
        exceptions = []
        texture_counts = {"sourceTextureHashMatches": 0, "sourceTextureHashMismatches": 0}

        result = compact_native_material(material, texture_images, legacy_material,
                                         legacy_textures, 15, exceptions, texture_counts)

        self.assertEqual(result["shader"], "Mysekai/Fixture/Basic")
        self.assertEqual(result["renderQueue"], 2065)
        self.assertEqual(result["validKeywords"], ["_USE_ALPHA_CLIP", "_RECEIVE_SHADOWS_OFF"])
        self.assertEqual(result["floats"], {"_UseAlphaClip": 1})
        self.assertNotIn("_MainTex", result["textureBindings"])
        self.assertEqual(result["textureBindings"]["_EmissionMaskTex"]["file"], "lamp_emission.png")
        self.assertEqual([row["property"] for row in exceptions], ["_EmissionMaskTex"])
        self.assertEqual(exceptions[0]["legacySha256"], "legacy-emission")
        self.assertFalse(exceptions[0]["sha256Match"])
        self.assertEqual(texture_counts, {"sourceTextureHashMatches": 1, "sourceTextureHashMismatches": 1})

    def test_missing_native_properties_are_explicit_and_do_not_guess(self):
        exceptions = []
        result = compact_native_material(
            {"name": "unknown", "extras": {}}, {}, {"name": "unknown"}, {}, 901, exceptions,
        )

        self.assertIsNone(result)
        self.assertEqual(exceptions, [{
            "fixtureId": 901,
            "materialName": "unknown",
            "reason": "canonical GLB material has no Unity shader extras",
        }])

    def test_compact_metadata_keeps_nondefault_opacity_and_picker_emission_color(self):
        exceptions = []
        result = compact_native_material(
            {"name": "fixture", "pbrMetallicRoughness": {
                "baseColorTexture": {"index": 0, "texCoord": 1},
            }, "extras": {"unity": {
                "shader": "Mysekai/Fixture/Basic",
                "textures": {"_MainTex": {"texture": 0}},
                "floats": {
                    "_BaseOpacity": 0.4,
                    "_UseEmissionColorPicker": 1,
                    "_EmissionIntensity": 2,
                    "_UseVertexColorBlend": 1,
                    "_UsePhenomenaLighting": 1,
                    "_Cull": 2,
                },
                "colors": {"_Color": [0.7, 0.8, 0.9, 1],
                           "_EmissionColor": [0.2, 0.4, 0.6, 1]},
            }}},
            {0: {"name": "fixture_base", "uri": "texture/0.png", "sha256": "same"}},
            {"name": "fixture", "texture": "fixture_base.png", "color": "#ffffff"},
            {"fixture_base.png": {"file": "fixture_base.png", "sha256": "same"}},
            1508,
            exceptions,
        )

        self.assertEqual(result["floats"], {
            "_BaseOpacity": 0.4,
            "_EmissionIntensity": 2,
            "_UseEmissionColorPicker": 1,
            "_UseVertexColorBlend": 1,
        })
        self.assertEqual(result["colors"], {
            "_Color": [0.7, 0.8, 0.9, 1],
            "_EmissionColor": [0.2, 0.4, 0.6, 1],
        })
        self.assertEqual(result["textureBindings"]["_MainTex"], {
            "file": "fixture_base.png", "channel": 1,
        })
        self.assertEqual(exceptions, [])

    def test_road_material_is_left_for_road_shader_owner(self):
        exceptions = []
        result = compact_native_material(
            {"name": "road", "extras": {"unity": {"shader": "Mysekai/Fixture/Road"}}},
            {}, {"name": "road"}, {}, 26, exceptions,
        )

        self.assertIsNone(result)
        self.assertIn("road material is owned by the road shader adapter", exceptions[0]["reason"])


if __name__ == "__main__":
    unittest.main()
