<script setup lang="ts">
declare const rec: { id: string; active: boolean } | undefined

// @case template-only-reference
const isShown = rec !== undefined && rec.active

// @case script-condition-and-template-reference
const isLinked = rec !== undefined && rec.active
const linkId = isLinked ? rec.id : ''

// @case script-condition-only
const isCounted = rec !== undefined && rec.active
const countId = isCounted ? rec.id : ''
</script>

<template>
  <p v-if="isShown">{{ linkId }} {{ countId }}</p>
  <p v-if="isLinked">{{ rec === undefined }}</p>
</template>
